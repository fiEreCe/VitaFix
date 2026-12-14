function providerUrl(value, errorCode) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(errorCode);
  }

  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  const localHttp = url.protocol === 'http:' && loopback && process.env.NODE_ENV !== 'production';
  if ((url.protocol !== 'https:' && !localHttp) || url.username || url.password || url.search || url.hash) {
    throw new Error(errorCode);
  }
  return url.origin + url.pathname.replace(/\/$/, '');
}

module.exports = providerUrl;
