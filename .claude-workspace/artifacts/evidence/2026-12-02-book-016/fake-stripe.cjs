// BOOK-016 local walk only: a Node preload (NODE_OPTIONS=--require) that sends the Stripe SDK's
// calls to connect.stripe.com and api.stripe.com to an in-process fake instead (the SDK's Node
// client uses https.request, which stays monkey-patchable). Nothing leaves the machine; every key,
// client id, code and account id in the walk is fake. Requests (method, host, path, form keys and
// the fake code) are appended to STRIPE_FAKE_LOG. Never used by the app.
//   codes: ac_walk_active, ac_walk_restricted, ac_walk_usd, ac_walk_taken, each with a per-run suffix
//   (`ac_walk_active_<run>`); a code used once → invalid_grant, as Stripe.
const fs = require('fs')
const http = require('http')
const https = require('https')
const LOG = process.env.STRIPE_FAKE_LOG || 'stripe-fake.jsonl'
const ACCOUNTS = {
  ac_walk_active: { id: 'acct_1WalkActive', charges_enabled: true, details_submitted: true, default_currency: 'hkd', reason: null },
  ac_walk_restricted: { id: 'acct_1WalkRestricted', charges_enabled: false, details_submitted: true, default_currency: 'hkd', reason: 'requirements.past_due' },
  ac_walk_usd: { id: 'acct_1WalkUsd', charges_enabled: true, details_submitted: true, default_currency: 'usd', reason: null },
  ac_walk_taken: { id: 'acct_1WalkTaken', charges_enabled: true, details_submitted: true, default_currency: 'hkd', reason: null },
}
const byId = Object.fromEntries(Object.values(ACCOUNTS).map((a) => [a.id, a]))
const used = new Set()

const server = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    const host = req.headers['x-fake-stripe-host']
    const form = new URLSearchParams(raw)
    const p = req.url.split('?')[0]
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json', 'request-id': 'req_walk' })
      res.end(JSON.stringify(body))
    }
    fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), method: req.method, host, path: p, keys: [...form.keys()], code: form.get('code') }) + '\n')
    if (host === 'connect.stripe.com' && p === '/oauth/token') {
      const code = form.get('code') ?? ''
      const acct = ACCOUNTS[code.replace(/_[0-9a-f]{8}$/, '')]
      if (!acct || used.has(code)) return send(400, { error: 'invalid_grant', error_description: `Authorization code does not exist: ${code}` })
      used.add(code)
      return send(200, {
        access_token: 'sk_test_walkFAKEaccess', refresh_token: 'rt_walkFAKErefresh', token_type: 'bearer',
        stripe_publishable_key: 'pk_test_walkFAKE', stripe_user_id: acct.id, scope: 'read_write', livemode: false,
      })
    }
    if (host === 'connect.stripe.com' && p === '/oauth/deauthorize') return send(200, { stripe_user_id: form.get('stripe_user_id') })
    const m = /^\/v1\/accounts\/(acct_[A-Za-z0-9]+)$/.exec(p)
    if (host === 'api.stripe.com' && m && byId[m[1]]) {
      const a = byId[m[1]]
      return send(200, {
        id: a.id, object: 'account', type: 'standard', charges_enabled: a.charges_enabled, details_submitted: a.details_submitted,
        default_currency: a.default_currency, requirements: { disabled_reason: a.reason },
      })
    }
    return send(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'walk fake: not handled' } })
  })
})
server.listen(0, '127.0.0.1')
server.unref()

const realRequest = https.request
https.request = function fakeStripeRequest(options, ...rest) {
  const host = options && typeof options === 'object' && !(options instanceof URL) ? options.hostname || options.host : null
  if (host === 'connect.stripe.com' || host === 'api.stripe.com') {
    const { agent, ciphers, ...o } = options
    void agent
    void ciphers
    return http.request({ ...o, host: '127.0.0.1', hostname: '127.0.0.1', port: server.address().port, headers: { ...o.headers, 'x-fake-stripe-host': host } }, ...rest)
  }
  return realRequest.call(this, options, ...rest)
}
