const weather = require('../src/weather');

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  await weather.refresh();
  res.status(200).json(weather.getWeather());
};
