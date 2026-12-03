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
    const commandeId = payload.id || payload.commande_id;
    const action = String(payload.action || "").trim();

    if (!commandeId) {
      return jsonResponse(400, { ok: false, error: "Identifiant de commande manquant." });
    }

    if (!["confirmer_paiement", "annuler_avant_depart", "enregistrer_retour"].includes(action)) {
      return jsonResponse(400, { ok: false, error: "Action non reconnue." });
    }

    const encodedId = encodeURIComponent(String(commandeId));
    const getRes = await fetch(
      `${supabaseUrl}/rest/v1/commandes_toplapin?id=eq.${encodedId}&select=*`,
      {
        headers: {
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`
        }
      }
    );

    const rows = await getRes.json();
    if (!getRes.ok || !Array.isArray(rows) || rows.length === 0) {
      return jsonResponse(404, { ok: false, error: "Commande introuvable dans Supabase." });
    }

    const commande = rows[0];
    let miseAJour = {};

    if (action === "confirmer_paiement") {
      miseAJour = {
        statut_paiement: "paye_confirme",
        confirme_le: new Date().toISOString()
      };
    } else if (action === "annuler_avant_depart") {
      if (commande.statut !== "en_attente") {
        return jsonResponse(400, {
          ok: false,
          error: "L'annulation n'est autorisée qu'avant le départ pour la livraison (statut en attente)."
        });
      }
      miseAJour = {
        statut: "annulee",
        statut_paiement: "annule_avant_depart",
        annulee_le: new Date().toISOString()
      };
    } else if (action === "enregistrer_retour") {
      const totalGeneral = Number(commande.total_general || 0);
      const retenueRetour = Math.round(totalGeneral * 0.045);
      const montantRembourse = Math.max(0, totalGeneral - retenueRetour);

      miseAJour = {
        statut: "retour_apres_livraison",
        statut_paiement: "rembourse_avec_retenue_4_5",
        retenue_retour: retenueRetour,
        montant_rembourse: montantRembourse,
        retour_le: new Date().toISOString()
      };
    }

    const patchRes = await fetch(
      `${supabaseUrl}/rest/v1/commandes_toplapin?id=eq.${encodedId}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          apikey: supabaseKey,
          Authorization: `Bearer ${supabaseKey}`,
          Prefer: "return=representation"
        },
        body: JSON.stringify(miseAJour)
      }
    );

    const patchBody = await patchRes.json();
    if (!patchRes.ok) {
      return jsonResponse(patchRes.status, {
        ok: false,
        error: "Échec de la mise à jour de la commande.",
        details: patchBody
      });
    }

    const commandeMaj = Array.isArray(patchBody) ? patchBody[0] : patchBody;
    return jsonResponse(200, { ok: true, commande: commandeMaj });
  } catch (err) {
    return jsonResponse(500, {
      ok: false,
      error: "Erreur interne du serveur.",
      details: err.message
    });
  }
};
