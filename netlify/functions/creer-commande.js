const PRIX_PRODUITS = {
  "entier-1-5kg": 7000,
  "entier-1-8kg": 8000,
  "entier-2-5kg-depouille": 10000,
  "entier-2-5kg-fume": 10000,
  "demi-1-8kg": 4500,
  "demi-2-5kg-fume": 5000,
  "cuisses-4": 4500
};

const TARIFS_ZONES = {
  "Yopougon": 1500,
  "Songon": 1500,
  "Songon Kassemblé": 1800,
  "Cocody": 2000,
  "Treichville à Port-Bouët (Marcory, Koumassi, Gonzagueville, Vridi)": 2000,
  "Anyama": 2000
};

const MODES_MOBILE_MONEY = ["Wave", "Orange Money"];
const MODES_AUTORISES = ["Wave", "Orange Money", "Espèces à la livraison"];

function jsonResponse(statusCode, data) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type"
    },
    body: JSON.stringify(data)
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return jsonResponse(200, { ok: true });
  }

  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { ok: false, error: "Méthode non autorisée." });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    return jsonResponse(500, {
      ok: false,
      error: "Configuration Supabase manquante sur Netlify."
    });
  }

  try {
    const payload = JSON.parse(event.body || "{}");

    const clientNom = String(payload.client_nom || payload.clientNom || "Client").trim() || "Client";
    const telPrincipal = String(payload.tel_principal || payload.telPrincipal || "")
      .replace(/\D+/g, "")
      .trim();
    const telSecondaireRaw = String(payload.tel_secondaire || payload.telSecondaire || "")
      .replace(/\D+/g, "")
      .trim();
    const telSecondaire = telSecondaireRaw.length > 0 ? telSecondaireRaw : null;

    const zone = String(payload.zone || "").trim();
    const adresse = String(payload.adresse || "").trim();
    const modePaiement = String(payload.modePaiement || payload.mode_paiement || "Wave").trim();

    if (telPrincipal.length < 10) {
      return jsonResponse(400, {
        ok: false,
        error: "Le numéro mobile principal est obligatoire pour la livraison."
      });
    }

    if (!TARIFS_ZONES[zone]) {
      return jsonResponse(400, {
        ok: false,
        error: "Zone de livraison invalide."
      });
    }

    if (!adresse) {
      return jsonResponse(400, {
        ok: false,
        error: "L'adresse exacte de livraison est obligatoire."
      });
    }

    if (!MODES_AUTORISES.includes(modePaiement)) {
      return jsonResponse(400, {
        ok: false,
        error: "Mode de paiement invalide."
      });
    }

    const indisponiblesSet = new Set(
      Array.isArray(payload.indisponibles) ? payload.indisponibles.map(String) : []
    );

    const itemsRaw = Array.isArray(payload.items) ? payload.items : [];
    if (itemsRaw.length === 0) {
      return jsonResponse(400, {
        ok: false,
        error: "Veuillez sélectionner au moins un produit disponible."
      });
    }

    // Comptage par produit et vérification d'indisponibilité
    const comptage = {};
    for (const rawId of itemsRaw) {
      const id = String(rawId || "").trim();
      if (!PRIX_PRODUITS[id]) {
        return jsonResponse(400, {
          ok: false,
          error: `Produit inconnu : ${id}`
        });
      }
      if (indisponiblesSet.has(id)) {
        return jsonResponse(400, {
          ok: false,
          error: `Le produit ${id} est actuellement indisponible.`
        });
      }
      comptage[id] = (comptage[id] || 0) + 1;
    }

    const decoupesMap =
      payload.decoupes && typeof payload.decoupes === "object" ? payload.decoupes : {};
    const avecDecoupeGlobale = Boolean(payload.avecDecoupe);

    let sousTotalProduits = 0;
    let fraisDecoupe = 0;

    for (const [id, qte] of Object.entries(comptage)) {
      sousTotalProduits += PRIX_PRODUITS[id] * qte;
      const decoupeLigne =
        Object.prototype.hasOwnProperty.call(decoupesMap, id)
          ? Boolean(decoupesMap[id])
          : avecDecoupeGlobale;
      if (decoupeLigne) {
        fraisDecoupe += 200 * qte;
      }
    }

    const montantCommande = sousTotalProduits + fraisDecoupe;

    // -3 % uniquement sur précommande Mobile Money avant livraison
    const estPrecommandeMobileMoney = MODES_MOBILE_MONEY.includes(modePaiement);
    const remisePrecommande = estPrecommandeMobileMoney
      ? Math.round(montantCommande * 0.03)
      : 0;
    const montantApresRemise = montantCommande - remisePrecommande;

    // -10 % uniquement sur les frais de livraison si montantCommande > 10 000 FCFA
    const fraisLivraisonBase = TARIFS_ZONES[zone];
    const remiseLivraison =
      montantCommande > 10000 ? Math.round(fraisLivraisonBase * 0.10) : 0;
    const fraisLivraisonNet = fraisLivraisonBase - remiseLivraison;

    const totalGeneral = montantApresRemise + fraisLivraisonNet;
    const statutPaiement = estPrecommandeMobileMoney
      ? "en_attente_verification"
      : "especes_a_la_livraison";

    const enregistrement = {
      client_nom: clientNom,
      tel_principal: telPrincipal,
      tel_secondaire: telSecondaire,
      items: itemsRaw,
      avec_decoupe: fraisDecoupe > 0,
      frais_decoupe: fraisDecoupe,
      zone,
      adresse,
      mode_paiement: modePaiement,
      montant_commande: montantCommande,
      remise_precommande: remisePrecommande,
      frais_livraison_base: fraisLivraisonBase,
      remise_livraison: remiseLivraison,
      frais_livraison_net: fraisLivraisonNet,
      total_general: totalGeneral,
      statut: "en_attente",
      statut_paiement: statutPaiement,
      fenetre_livraison: "08:00-19:00"
    };

    const insertRes = await fetch(`${supabaseUrl}/rest/v1/commandes_toplapin`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Prefer: "return=representation"
      },
      body: JSON.stringify(enregistrement)
    });

    const insertBody = await insertRes.json();

    if (!insertRes.ok) {
      return jsonResponse(insertRes.status, {
        ok: false,
        error: "Erreur lors de l'enregistrement dans Supabase.",
        details: insertBody
      });
    }

    const commandeCree = Array.isArray(insertBody) ? insertBody[0] : insertBody;

    return jsonResponse(200, {
      ok: true,
      commande: commandeCree
    });
  } catch (err) {
    return jsonResponse(500, {
      ok: false,
      error: "Erreur interne du serveur.",
      details: err.message
    });
  }
};
