const test=require('node:test');
const assert=require('node:assert/strict');
const {sanychVendorAuthCompatibilityV1_:f}=require('./sanych_vendor_readonly_envelope.js');
for(const [name,state,expected] of [
  [
    "fresh access",
    {
      "hasAccess": true
    },
    "one_provider_read"
  ],
  [
    "unknown expiry no refresh config",
    {
      "hasAccess": true,
      "needsRenewal": true
    },
    "one_provider_read"
  ],
  [
    "expired hint schedules allowed routine",
    {
      "hasAccess": true,
      "needsRenewal": true,
      "allowedRenewalConfig": true
    },
    "invoke_routine_once"
  ],
  [
    "missing token with registered refresh",
    {
      "hasAccess": false,
      "needsRenewal": true,
      "allowedRenewalConfig": true
    },
    "invoke_routine_once"
  ],
  [
    "no authorized access/config",
    {
      "hasAccess": false,
      "needsRenewal": true
    },
    "no_credential"
  ],
  [
    "routine minted without expiry",
    {
      "renewalAttempted": true,
      "normalAccessOk": true,
      "hasAccess": true
    },
    "one_provider_read"
  ],
  [
    "routine kept prior authorized access",
    {
      "renewalAttempted": true,
      "normalAccessOk": true,
      "hasAccess": true,
      "refreshed": false
    },
    "one_provider_read"
  ],
  [
    "local expiry still stale after renewal",
    {
      "renewalAttempted": true,
      "normalAccessOk": true,
      "hasAccess": true,
      "needsRenewal": true,
      "allowedRenewalConfig": true
    },
    "one_provider_read"
  ],
  [
    "after renewal provider access not available",
    {
      "renewalAttempted": true,
      "normalAccessOk": false,
      "hasAccess": false,
      "allowedRenewalConfig": true
    },
    "no_credential"
  ],
  [
    "inconsistent routine result fails closed",
    {
      "renewalAttempted": true,
      "normalAccessOk": true,
      "hasAccess": false
    },
    "no_credential"
  ],
  [
    "no second renewal when after state exists",
    {
      "renewalAttempted": true,
      "normalAccessOk": false,
      "hasAccess": true,
      "needsRenewal": true,
      "allowedRenewalConfig": true
    },
    "no_credential"
  ]
])test(name,()=>assert.equal(f(state),expected));
