# Shared Apps Script project deploy serialization (draft, no rollout)

The stock/K2, Ozon hosted and central Sellmonitor worker workflows resolve to the same bound Apps Script project. Source updates are whole-project transfers even when the intended semantic change is one module. The central worker and stock/Ozon workflows currently use different GitHub concurrency groups; this permits overlapping pulls/pushes and invalidates earlier manifest proofs.

**Proposed future contract (not active):**
- All code-mutating routes targeting this project join a single stable project alias group `wb-os-shared-appsscript-project-deploy`, `cancel-in-progress: false`. Never include the private project ID in logs.
- GitHub concurrency alone may replace a pending run; an explicit owner-reviewed request ledger records request ID, exact reviewed head, expected full manifest/non-target manifest, candidate code/whole manifest, owner and state. Pending cancellation is visible and requires review; never silently treat it as deployment.
- Claim only one active project-wide lease under a short atomic lock. Before any push, independently pull the full project and compare exact manifest; prepare one authorized semantic diff, syntax/global namespace check; second immediate pull must still match. No external/Mac source edit during the reviewed apply window.
- Exactly one push attempt. Independently pull back; verify expected target and all non-target bytes. Old or ambiguous readback is held for review, no blind retry or automatic rollback. No trigger/version/ACL changes unless the specific request separately authorizes them.
- Existing broad workflows are not changed in this draft; their triggers can auto-deploy on default-branch edits. Migration must be reviewed as a coordinated deployment-control change, not merged casually.
- Known source-mutating routes to migrate together: `wb-os-deploy-k2.yml`, `ozon-appscript-hosted-deploy.yml`, `sellmonitor-github-deploy.yml`, and any future isolated branch apply for the same project. Read-only proof may share the same group without source mutation.
