const app = require('./app');

// Simulation d'un crash au démarrage en production (pour tester le rollback auto)
process.exit(1);

// Port d'écoute configurable via la variable d'environnement PORT (3000 par défaut)
const PORT = Number(process.env.PORT) || 3000;

app.listen(PORT, () => {
  console.log(`Serveur Todo DevOps démarré sur http://0.0.0.0:${PORT}`);
});
