const request = require('supertest');
const app = require('../src/app');

describe('API Todo DevOps', () => {
  // Conserve les variables d'environnement originales pour les restaurer après chaque test
  const originalEnv = { ...process.env };

  beforeEach(() => {
    // Repart d'une liste vide pour isoler chaque test
    app.resetTodos([]);
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  describe('GET /api/health', () => {
    it('retourne 200 avec status ok et uptime numérique', async () => {
      const res = await request(app).get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
      expect(typeof res.body.uptime).toBe('number');
      expect(res.body.uptime).toBeGreaterThanOrEqual(0);
    });
  });

  describe('GET /api/version', () => {
    it('retourne les variables APP_VERSION, GIT_SHA et BUILD_TIME', async () => {
      process.env.APP_VERSION = 'sha-a1b2c3d';
      process.env.GIT_SHA = 'a1b2c3d4e5f6789012345678901234567890abcd';
      process.env.BUILD_TIME = '2026-01-15T10:30:00Z';

      const res = await request(app).get('/api/version');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        version: 'sha-a1b2c3d',
        gitSha: 'a1b2c3d4e5f6789012345678901234567890abcd',
        buildTime: '2026-01-15T10:30:00Z',
      });
    });

    it('retourne "unknown" quand les variables ne sont pas définies', async () => {
      delete process.env.APP_VERSION;
      delete process.env.GIT_SHA;
      delete process.env.BUILD_TIME;

      const res = await request(app).get('/api/version');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        version: 'unknown',
        gitSha: 'unknown',
        buildTime: 'unknown',
      });
    });
  });

  describe('CRUD /api/todos', () => {
    it('crée une tâche valide et renvoie 201', async () => {
      const res = await request(app)
        .post('/api/todos')
        .send({ title: 'Configurer GHCR', priority: 'high' });

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        title: 'Configurer GHCR',
        priority: 'high',
        done: false,
      });
      expect(typeof res.body.id).toBe('string');
      expect(typeof res.body.createdAt).toBe('string');
    });

    it('rejette une création invalide avec 400 (titre vide ou priorité invalide)', async () => {
      const emptyTitle = await request(app)
        .post('/api/todos')
        .send({ title: '   ', priority: 'low' });
      expect(emptyTitle.status).toBe(400);

      const nonStringTitle = await request(app)
        .post('/api/todos')
        .send({ title: 12345, priority: 'medium' });
      expect(nonStringTitle.status).toBe(400);

      const invalidPriority = await request(app)
        .post('/api/todos')
        .send({ title: 'Tâche test', priority: 'urgent' });
      expect(invalidPriority.status).toBe(400);
    });

    it('liste les tâches existantes', async () => {
      await request(app).post('/api/todos').send({ title: 'Première tâche', priority: 'low' });
      await request(app).post('/api/todos').send({ title: 'Seconde tâche', priority: 'high' });

      const res = await request(app).get('/api/todos');

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(2);
      expect(res.body.map((t) => t.title)).toEqual(['Seconde tâche', 'Première tâche']);
    });

    it('met à jour done et title via PATCH /api/todos/:id', async () => {
      const created = await request(app)
        .post('/api/todos')
        .send({ title: 'Ancien titre', priority: 'medium' });

      const updated = await request(app)
        .patch(`/api/todos/${created.body.id}`)
        .send({ done: true, title: 'Nouveau titre' });

      expect(updated.status).toBe(200);
      expect(updated.body.done).toBe(true);
      expect(updated.body.title).toBe('Nouveau titre');
    });

    it('renvoie 400 si le payload PATCH est invalide', async () => {
      const created = await request(app)
        .post('/api/todos')
        .send({ title: 'Tâche à valider', priority: 'low' });

      const badDone = await request(app)
        .patch(`/api/todos/${created.body.id}`)
        .send({ done: 'oui' });
      expect(badDone.status).toBe(400);

      const emptyPatch = await request(app).patch(`/api/todos/${created.body.id}`).send({});
      expect(emptyPatch.status).toBe(400);
    });

    it('supprime une tâche existante et renvoie 204', async () => {
      const created = await request(app)
        .post('/api/todos')
        .send({ title: 'À supprimer', priority: 'low' });

      const delRes = await request(app).delete(`/api/todos/${created.body.id}`);
      expect(delRes.status).toBe(204);

      const listRes = await request(app).get('/api/todos');
      expect(listRes.body).toHaveLength(0);
    });

    it('renvoie 404 pour un identifiant inconnu sur PATCH et DELETE', async () => {
      const patchRes = await request(app).patch('/api/todos/id-inexistant').send({ done: true });
      expect(patchRes.status).toBe(404);

      const delRes = await request(app).delete('/api/todos/id-inexistant');
      expect(delRes.status).toBe(404);
    });
  });
});
