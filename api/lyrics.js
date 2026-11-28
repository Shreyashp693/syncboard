const { fetchLyrics } = require('../src/lyrics');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const { artist, track } = req.query || {};
  if (!artist || !track) {
    return res.status(400).json({ error: 'Missing artist or track query parameter' });
  }
  const result = await fetchLyrics(artist, track);
  if (!result) return res.status(404).json({ error: 'Lyrics not found' });
  res.status(200).json(result);
};
