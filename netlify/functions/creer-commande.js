const PRIX_PRODUITS = {
  "2-5kg-dore": { nom: "2,5 kg doré", prix: 10000 },
  "2-5kg-pele": { nom: "2,5 kg pelé", prix: 10000 },
  "1-8kg-pele": { nom: "1,8 kg pelé", prix: 8000 },
  "1-5kg-pele": { nom: "1,5 kg pelé", prix: 7000 },
  "demi-lapin-pele": { nom: "1/2 lapin pelé", prix: 4500 },
  "4-cuisses-pele": { nom: "4 Cuisses de lapin pelé", prix: 4500 }
};

const TARIFS_ZONES = {
  "Yopougon": 1500,
  "Songon": 1500,
  "Songon Kassemblé": 1800,
  "Cocody": 2000,
  "Treichville à Port-Bouët (Marcory, Koumassi, Gonzagueville, Vridi)": 2000,
  "Anyama": 2000,
  "Bingerville": 2500,
  "Grand-Bassam": 3000
};

const COUT_DECOUPE_UNITE = 200;

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    },
    body: JSON.stringify(body)
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return jsonResponse(200, { ok: true });
  }

  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { ok: false, error: "Méthode non autorisée. Utilisez POST." });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return jsonResponse(500, {
      ok: false,
      error: "Configuration Supabase manquante dans les variables d'environnement Netlify."
    });
  }

  let payload;
  try {
    payload = event.body ? JSON.parse(event.body) : {};
  } catch (_) {
    return jsonResponse(400, { ok: false, error: "Corps de requête JSON invalide." });
  }

  const clientNom = String(payload.client_nom || "Client").trim() || "Client";
  const telPrincipal = String(payload.tel_principal || "").replace(/\D+/g, "").trim();
  const telSecondaireRaw = String(payload.tel_secondaire || "").replace(/\D+/g, "").trim();
  const telSecondaire = telSecondaireRaw || null;
  const zone = String(payload.zone || "").trim();
  const adresse = String(payload.adresse || "").trim();
  const modePaiement = String(payload.modePaiement || "Espèces à la livraison").trim();
  const items = Array.isArray(payload.items) ? payload.items : [];
  const decoupes = payload.decoupes && typeof payload.decoupes === "object" ? payload.decoupes : {};
  const indisponibles = new Set(Array.isArray(payload.indisponibles) ? payload.indisponibles : []);

  if (telPrincipal.length < 8) {
    return jsonResponse(400, {
      ok: false,
      error: "Le numéro mobile principal est obligatoire."
    });
  }

  if (!adresse) {
    return jsonResponse(400, {
      ok: false,
      error: "L'adresse exacte de livraison est obligatoire."
    });
  }

  if (!Object.prototype.hasOwnProperty.call(TARIFS_ZONES, zone)) {
    return jsonResponse(400, {
      ok: false,
      error: `Zone de livraison non reconnue : ${zone}`
    });
  }

  const itemsValides = items.filter(
    (id) => Object.prototype.hasOwnProperty.call(PRIX_PRODUITS, id) && !indisponibles.has(id)
  );

  if (itemsValides.length === 0) {
    return jsonResponse(400, {
      ok: false,
      error: "Aucun produit disponible sélectionné."
    });
  }

  let montantProduitsDecoupe = 0;
  const detailArticles = [];

  for (const id of itemsValides) {
    const prod = PRIX_PRODUITS[id];
    const avecDecoupeItem = Boolean(decoupes[id]);
    const prixArticle = prod.prix + (avecDecoupeItem ? COUT_DECOUPE_UNITE : 0);
    montantProduitsDecoupe += prixArticle;
    detailArticles.push({
      id,
      nom: prod.nom,
      prix_base: prod.prix,
      decoupe: avecDecoupeItem,
      frais_decoupe: avecDecoupeItem ? COUT_DECOUPE_UNITE : 0,
      sous_total: prixArticle
    });
  }

  const estMobileMoney = modePaiement === "Wave" || modePaiement === "Orange Money";
  const remisePrecommande = estMobileMoney ? Math.round(montantProduitsDecoupe * 0.03) : 0;
  const apresRemisePrecommande = montantProduitsDecoupe - remisePrecommande;

  const fraisLivraisonBase = TARIFS_ZONES[zone];
  const remiseLivraison =
    montantProduitsDecoupe > 10000 ? Math.round(fraisLivraisonBase * 0.10) : 0;
  const fraisLivraisonNet = fraisLivraisonBase - remiseLivraison;
  const totalGeneral = apresRemisePrecommande + fraisLivraisonNet;

  const enregistrement = {
    client_nom: clientNom,
    tel_principal: telPrincipal,
    tel_secondaire: telSecondaire,
    zone,
    adresse,
    mode_paiement: modePaiement,
    statut: "en_attente",
    articles: detailArticles,
    montant_produits_decoupe: montantProduitsDecoupe,
    remise_precommande: remisePrecommande,
    frais_livraison_base: fraisLivraisonBase,
    remise_livraison: remiseLivraison,
    frais_livraison_net: fraisLivraisonNet,
    total_general: totalGeneral,
    taux_retenue_retour: 4.5
  };

  try {
    const endpoint = `${supabaseUrl.replace(/\/+$/, "")}/rest/v1/commandes_toplapin`;
    const dbRes = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Prefer: "return=representation"
      },
      body: JSON.stringify(enregistrement)
    });

    const rawText = await dbRes.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
      parsed = null;
    }

    if (!dbRes.ok) {
      const detailDb =
        (parsed && (parsed.message || parsed.details || parsed.hint)) ||
        rawText.slice(0, 200) ||
        `Erreur Supabase (${dbRes.status})`;
      return jsonResponse(dbRes.status, {
        ok: false,
        error: `Échec insertion Supabase : ${detailDb}`
      });
    }

    const commandeCreee = Array.isArray(parsed) && parsed.length > 0 ? parsed[0] : enregistrement;

    return jsonResponse(201, {
      ok: true,
      commande: commandeCreee
    });
  } catch (err) {
    return jsonResponse(500, {
      ok: false,
      error: `Erreur réseau vers Supabase : ${(err && err.message) || "inconnue"}`
    });
  }
};
