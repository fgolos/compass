'use strict';

const { fetchFile, putFile, validateData, httpError } = require('./_lib.js');

const MAX_BODY = 300 * 1024;

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Метод не поддерживается' });
  }
  try {
    const body = req.body;
    if (!body || typeof body !== 'object') throw httpError(400, 'Ожидается JSON-тело запроса');
    if (JSON.stringify(body).length > MAX_BODY) throw httpError(413, 'Слишком большой запрос');
    const { data, sha } = body;
    if (typeof sha !== 'string' || !/^[0-9a-f]{40}$/.test(sha)) {
      throw httpError(400, 'Нет корректного sha исходной версии');
    }
    const canonical = validateData(data);
    const current = await fetchFile();
    if (current.sha === sha && Array.isArray(current.data.archive) && data.archive === undefined) {
      throw httpError(409, 'Эта версия содержит архив. Обновите Компас перед сохранением, чтобы не потерять его.');
    }
    const content = JSON.stringify(canonical, null, 2) + '\n';
    const result = await putFile(content, sha);
    return res.status(200).json({
      ok: true,
      sha: result.content && result.content.sha,
      commit: result.commit && result.commit.html_url,
    });
  } catch (e) {
    return res.status(e.status || 502).json({ error: e.message });
  }
};
