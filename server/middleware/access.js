const { createHash, createHmac, timingSafeEqual } = require('node:crypto');
const { publicError, sendError } = require('../utils/appError');

const WINDOW_SECONDS = 12 * 60 * 60;
const CODE_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

function digest(value) {
  return createHash('sha256').update(value).digest();
}

function createAccess({ code, secure, now = Date.now }) {
  const configured = typeof code === 'string' && CODE_PATTERN.test(code);
  const codeDigest = configured ? digest(code) : null;
  const cookieName = secure ? '__Host-vitafix_access' : 'vitafix_access';
  const seconds = () => Math.floor(now() / 1000);
  const sign = expiry => createHmac('sha256', code).update(`vitafix-access-v1:${expiry}`).digest('base64url');

  function validCookie(header) {
    const prefix = `${cookieName}=`;
    const cookie = header?.split(';').map(value => value.trim()).find(value => value.startsWith(prefix));
    const match = /^(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(cookie?.slice(prefix.length) || '');
    if (!match || Number(match[1]) <= seconds()) return false;
    return timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(match[1])));
  }

  function unavailable(res) {
    return sendError(res, publicError('ACCESS_UNAVAILABLE', '实时服务尚未开放，请联系管理员。', { status: 503 }));
  }

  function requireAccess(req, res, next) {
    res.set('Cache-Control', 'private, no-store');
    if (!configured) return unavailable(res);
    if (validCookie(req.headers.cookie)) return next();
    return sendError(res, publicError('ACCESS_REQUIRED', '请输入访问码后继续。', { status: 401 }));
  }

  function login(req, res) {
    res.set('Cache-Control', 'private, no-store');
    if (!configured) return unavailable(res);
    const input = req.body?.code;
    if (typeof input !== 'string' || !CODE_PATTERN.test(input) || !timingSafeEqual(digest(input), codeDigest)) {
      return sendError(res, publicError('ACCESS_CODE_INVALID', '访问码有误，请检查后重试。', { status: 401 }));
    }

    const expiry = String(seconds() + WINDOW_SECONDS);
    res.cookie(cookieName, `${expiry}.${sign(expiry)}`, {
      httpOnly: true,
      secure,
      sameSite: 'strict',
      path: '/',
      maxAge: WINDOW_SECONDS * 1000,
    });
    return res.json({ ok: true });
  }

  return { login, requireAccess };
}

module.exports = { createAccess };
