'use strict';

const { fetchFile } = require('./_lib.js');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Метод не поддерживается' });
  }
  try {
    const { data, sha } = await fetchFile();
    return res.status(200).json({ data, sha });
  } catch (e) {
    return res.status(e.status || 502).json({ error: e.message });
  }
};
