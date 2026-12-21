const jwt = require('jsonwebtoken');

// Two kinds of session share one signing secret but can never stand in for
// each other: every token carries `typ`, and verifyToken() rejects any token
// whose typ isn't the one the route expects.
//   operator — KGT platform staff (middleware/operatorAuth.js)   { operatorId }
//   client   — a customer company's own login (clientAuth.js)    { tenantUserId }
// A client token deliberately carries no tenantId: the tenant is always
// looked up from the TenantUser row, so nothing in a token (or a request)
// can point a client at another company's data.

const DEV_JWT_SECRET = 'dev-secret-change-me'; // assertProdSafety refuses to boot production with this
// signup — proof that a signup email was verified by OTP, presented to
//          /register/complete (services/verificationService.js)  { email, verificationId }
// crm_oauth — short-lived state carried through a CRM OAuth redirect so the
//          public callback can trust which tenant/region it's for (routes/crmOAuth.routes.js) { tenantId, region }
// email_oauth — short-lived state carried through a Google/Microsoft email OAuth
//          redirect, so the public callback trusts the tenant/provider it's for
//          (routes/emailOAuth.routes.js) { tenantId, provider, actor }
// sheets_oauth — short-lived state carried through a Google Sheets OAuth redirect,
//          so the public callback trusts which tenant it's for (Feature 8,
//          routes/sheetsOAuth.routes.js) { tenantId, actor }
// hubspot_oauth — short-lived state carried through a HubSpot CRM OAuth redirect,
//          so the public callback trusts which tenant it's for (Feature 9,
//          routes/hubspotOAuth.routes.js) { tenantId }
const TOKEN_TTL = { operator: '12h', client: '7d', signup: '2h', crm_oauth: '15m', email_oauth: '15m', sheets_oauth: '15m', hubspot_oauth: '15m' };

// Only HS256 is ever issued, so only HS256 is ever accepted: a token that
// names another algorithm ('none', or an asymmetric one) is refused outright.
const ALGORITHM = 'HS256';

function jwtSecret() {
  return process.env.JWT_SECRET || DEV_JWT_SECRET;
}

function signToken(typ, claims) {
  if (!TOKEN_TTL[typ]) throw new Error(`Unknown token type "${typ}"`);
  return jwt.sign({ ...claims, typ }, jwtSecret(), { algorithm: ALGORITHM, expiresIn: TOKEN_TTL[typ] });
}

/** @returns the token's claims, or null if it's invalid, expired, or of another type */
function verifyToken(token, typ) {
  try {
    const claims = jwt.verify(token, jwtSecret(), { algorithms: [ALGORITHM] });
    return claims.typ === typ ? claims : null;
  } catch {
    return null;
  }
}

function bearer(req) {
  const header = req.headers.authorization || '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
}

module.exports = { signToken, verifyToken, bearer };
