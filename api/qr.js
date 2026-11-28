const QRCode = require('qrcode');

module.exports = async (req, res) => {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'syncboard.vercel.app';
  const proto = req.headers['x-forwarded-proto'] || 'https';
  const url = `${proto}://${host}`;
  const png = await QRCode.toBuffer(url, { width: 300, margin: 2, color: { dark: '#2dd4bf', light: '#0b0d14' } });
  res.setHeader('Content-Type', 'image/png');
  res.status(200).send(png);
};
