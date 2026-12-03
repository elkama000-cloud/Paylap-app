const CACHE_NAME = "paylap-toplapin-v2";
const FICHIERS_STATIQUES = [
  "./",
  "./index.html",
  "./gestion.html",
  "./manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(FICHIERS_STATIQUES))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Réseau d'abord pour le HTML et les appels API/fonctions Netlify afin d'éviter les données périmées
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (
    event.request.method !== "GET" ||
    url.pathname.startsWith("/.netlify/functions/") ||
    url.pathname.endsWith(".html")
  ) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then((cached) => {
      return (
        cached ||
        fetch(event.request).then((response) => {
          const copie = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copie));
          return response;
        })
      );
    })
  );
});

// Affichage des notifications numérotées de 1 à 99
self.addEventListener("push", (event) => {
  let donnees = {};
  try {
    donnees = event.data ? event.data.json() : {};
  } catch (_) {
    donnees = {};
  }

  const compteurBrut = Number(donnees.count || donnees.badge || 1);
  const numeroNotif = Math.min(99, Math.max(1, Number.isFinite(compteurBrut) ? compteurBrut : 1));
  const titre = donnees.title || `TOP-LAPIN • Nouvelle commande (#${numeroNotif})`;
  const corps =
    donnees.body ||
    `Commande #${numeroNotif} reçue (8h00–19h00). Ouvrez gestion.html pour vérifier le paiement.`;

  event.waitUntil(
    (async () => {
      if (self.registration && "setAppBadge" in self.registration) {
        try {
          await self.registration.setAppBadge(numeroNotif);
        } catch (_) {}
      }
      await self.registration.showNotification(titre, {
        body: corps,
        icon: "manifest.json",
        tag: "paylap-commande",
        renotify: true,
        data: { url: "./gestion.html", count: numeroNotif }
      });
    })()
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const cible = (event.notification.data && event.notification.data.url) || "./gestion.html";
  event.waitUntil(
    clients.matchAll({ type: "window", includeUncontrolled: true }).then((listeClients) => {
      for (const client of listeClients) {
        if ("focus" in client) {
          client.navigate(cible);
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(cible);
      }
    })
  );
});
