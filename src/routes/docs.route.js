const fs = require('fs');
const path = require('path');
const { marked } = require('marked');

async function docsRoutes(fastify, options) {
  fastify.get('/docs', async (request, reply) => {
    let markdown;
    try {
      markdown = fs.readFileSync(path.join(__dirname, '..', '..', 'API_DOCUMENTATION.md'), 'utf-8');
    } catch (err) {
      return reply.code(404).send({ error: 'Documentation introuvable' });
    }

    const contentHtml = marked.parse(markdown);

    const page = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <title>Documentation API — Iwaco</title>
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { font-family: -apple-system, Segoe UI, Roboto, sans-serif; max-width: 860px; margin: 40px auto; padding: 0 20px; line-height: 1.6; color: #1B2631; }
    h1, h2, h3 { color: #2874A6; }
    code { background: #F2F2F2; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
    pre { background: #F2F2F2; padding: 16px; border-radius: 8px; overflow-x: auto; }
    pre code { background: none; padding: 0; }
    table { border-collapse: collapse; width: 100%; margin: 16px 0; }
    th, td { border: 1px solid #EEEEEF; padding: 8px 12px; text-align: left; }
    th { background: #F8F9F9; }
  </style>
</head>
<body>
${contentHtml}
</body>
</html>`;

    reply.header('Content-Type', 'text/html; charset=utf-8');
    return reply.send(page);
  });
}

module.exports = docsRoutes;