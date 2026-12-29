# RemindCore Next model card

**Status:** promoted
**Version:** 0.5.0
**Selected capacity:** 4096 hash buckets
**Trainer:** `logreg-lbfgs`

The added student heads are project-owned, zero-initialized classifiers trained from scratch. Qwen supplied only deterministically curated wording; no Qwen weights, private user data, or conversation logs were used.

## Developer challenge (INT8 quantized, 390 rows)

- Route accuracy: 92.6%
- First capability accuracy: 67.2%
- Action count accuracy: 90.3%
- Exact ordered sequence accuracy: 57.7%
- Multi-action exact accuracy: 71.4%
- Selective routing precision/coverage: 100.0% / 39.2%
- Dialogue relation accuracy: 95.9%
- Requested attribute accuracy: 87.9%
- Scope accuracy: 96.7%
- Selection accuracy: 92.6%
- Turn-kind accuracy: 87.2%
- Quantization drop (exact sequence): 0.00 pt

The challenge was evaluated in 8 recorded engineering rounds while the generic multi-action decoder, trainer, and runtime parity were improved. It is not untouched or independently human-blind. The honest human-blind count remains zero until Phase 8. The model is advisory only and cannot resolve, confirm, execute, or persist an action.
