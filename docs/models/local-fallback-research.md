# Local Fallback Model Research (Late 2026)

This note compares fast, small local LLMs that could replace or complement the current optional `Qwen3-1.7B-Q4_K_M` fallback (`node-llama-cpp 3.20.0`, CPU-first across Windows, macOS, and Linux). It pairs public benchmarks with exact measurements from this repository and outlines concrete, non-breaking runtime speedups ranked by impact.

## Current Baseline: `Qwen3-1.7B-Q4_K_M`

- **Artifact & license:** 1,282,439,264 bytes (`1.28 GB`, `Q4_K_M`), Apache-2.0, SHA-256 `d2387ca2dbfee2ffabce7120d3770dadca0b293052bc2f0e138fdc940d9bc7b5`.
- **Runtime setup:** `node-llama-cpp 3.20.0` in an isolated utility worker (`apps/desktop/resources/workers/flex-model-worker.cjs`), with `compact` / `balanced` / `performance` hardware tiers (`apps/desktop/src/main/flex-model-profile.ts`).
- **Prompt budget:** `PLAN_SYSTEM_PROMPT` is ~3,563 chars (~495 words / ~890 tokens before request data and operation guide; total ~965–1,006 input tokens). `CHAT_SYSTEM_PROMPT` is ~1,459 chars (~202 words / ~364 tokens before profile, facts, and turns).
- **Measured CPU performance** (Windows x64, AMD Ryzen AI 9 HX 370, 24 logical threads, 31.12 GiB RAM, `performance` tier / 16 threads, ~5.8 tok/s CPU):
  - Integrity SHA-256 pass: `1,579.65 ms`; model load: `4,075.03 ms` (`docs/evaluation/qwen-runtime-phase7.md`).
  - Cold constrained plan: `74,403 ms` (phase 7 probe) to `97,500 ms` (Dec 16 audit, against a 90 s timeout budget).
  - Warm plan latency: `13.4–19.7 s` (phase 7 probe); `17.4 s` p95 (`real-qwen.latest.json`); `22.6 s` median (Dec 16 audit).
  - Warm chat latency: `11.5–22.0 s` (`21.9 s` p95, `14.7 s` first-token p95).
  - Peak worker RSS: `2,850 MiB` (`real-qwen.latest.json`); `2,335.8 MiB` micro-workload.
- **Measured quality (`evals/flex-model/phase0-quality/real-qwen.latest.json`):** `10/12` raw assertions passed (`100%` grounding, `0` false write claims), but two additional defects slipped past missing envelope-`kind` assertions:
  - `plan.mixed-event-reminder` (**FAIL**): `reminder.create` omitted `titleText` for `"submit the insurance form"`.
  - `chat.greeting-capabilities` (**FAIL**): emitted `kind: "clarification"` (`"Please share your notes or any specific requests you'd like assistance with."`) instead of an `answer`.
  - `chat.general-study-advice` (false pass): emitted `kind: "refusal"` (`"I cannot provide personal advice on study sessions."`).
  - `chat.offline-current-fact` (false pass): emitted `kind: "clarification"` instead of `kind: "offline-limit"`.

## Candidate Comparison

> Benchmarks from vendor releases and community evaluations use different hardware/harnesses; treat them as a shortlist to verify against `evals/flex-model/phase0-quality/` and `scripts/check-flex-phase7.ts` on target CPUs before shipping.

| Model                                    | Params / Q4_K_M size                | Architecture                                           | Context       | License                                     | Reported strengths & caveats                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------- | ----------------------------------- | ------------------------------------------------------ | ------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`Qwen3-1.7B-Q4_K_M`** (baseline)       | 1.7B / `1.28 GB`                    | Dense Transformer                                      | 32K (4K used) | Apache-2.0                                  | Verified in `node-llama-cpp 3.20.0`, permissive license, 10/12 phase 0 quality. Slow on CPU (~5.8 tok/s, 11.5–22.6 s warm), 2.85 GiB peak RSS.                                                                                                                                                                                     |
| **`LiquidAI/LFM2.5-1.2B-Instruct-GGUF`** | 1.17B / `~731 MB`                   | Hybrid (gated conv + attention)                        | 32K           | LFM Open License v1.0 (free <\$10M revenue) | ~2.3–2.8x faster prefill and ~1.7–2.2x faster decode vs `Qwen3-1.7B` per LFM2 report; 0.920 tool-calling benchmark score (~1.57 s latency); strong edge/CPU speed (reported up to 239 tok/s decode on high-end AMD CPU in `Q4_0`, <1 GB RAM footprint). Top speed-first replacement candidate for small phrasing/extraction tasks. |
| **`LiquidAI/LFM3-1.7B-GGUF`**            | 1.73B / `~1.1 GB`                   | Tri-hybrid (13 conv + 5 SWA + 6 global attn, Oct 2026) | 256K          | LFM Open License v1.0 (free <\$10M revenue) | Built specifically for local agents, native tool calling, and structured JSON output; strong BFCL v4 results (~71.4 reported on derivatives). **Requires `node-llama-cpp` architecture verification** before adoption (newer Oct 2026 architecture may need a newer bundled `llama.cpp`).                                          |
| **`Qwen3.5-0.8B` / `Qwen3.5-2B`**        | 0.8B / 2B (`~1.4 GB` INT4 for 0.8B) | Hybrid (Gated DeltaNet 3:1 + Gated Attention)          | 262K          | Apache-2.0                                  | Native tool calling, unified multimodal foundation, default non-thinking mode on `Qwen3.5-2B` (avoiding `/no_think` quirks). **Verify `node-llama-cpp 3.20.0` Gated DeltaNet support**, text-only GGUF stripping (to avoid vision-tower bloat), and non-thinking behavior before adopting.                                         |
| **`Gemma 4 E2B`**                        | 2.3B effective (5.1B stored w/ PLE) | Multimodal w/ per-layer embeddings                     | —             | Apache-2.0                                  | Permissive Apache-2.0 shift from older Gemma licenses and strong MMLU-Pro for its class, but heavy memory footprint (~5–6.6 GB RAM/VRAM at `Q4_K_M`) and slow on modest CPUs (~6.6 tok/s exploratory). Better suited to GPU/NPU than CPU-first desktop fallback.                                                                   |
| **`Llama 3.2 1B Instruct`**              | 1.2B / `~0.8 GB`                    | Dense Transformer                                      | 128K          | Llama 3.2 Community                         | Baseline comparison only: mature runtime support, but noticeably weaker than `LFM2.5-1.2B-Instruct`, `LFM3-1.7B`, and `Qwen3-1.7B` on structured JSON extraction, instruction following, and tool-calling benchmarks.                                                                                                              |

## License Considerations

- **Apache-2.0 (`Qwen3-1.7B`, `Qwen3.5-0.8B/2B`, `Gemma 4 E2B`):** Permissive for commercial and open-source redistribution with no revenue cap (preserve copyright and `NOTICE` files).
- **LFM Open License v1.0 (`LFM2.5-1.2B-Instruct`, `LFM3-1.7B`):** Based on Apache-2.0 with **one critical restriction**: free commercial use is limited to Legal Entities (including controlling/affiliated entities under common control) under **\$10M USD annual revenue**. Non-commercial, research, and qualifying non-profit use are exempt; no copyleft requirement on derivatives, but copyright/attribution notices must be retained. Because `Remind Me` itself is MIT-licensed, any commercial distributor approaching \$10M revenue would need a separate Liquid AI license or an Apache-2.0 fallback.

## Non-Breaking Runtime Speedups (Ranked by Impact)

These improvements work today with `Qwen3-1.7B-Q4_K_M` (and carry directly over to any successor model):

1. **Compress `PLAN_SYSTEM_PROMPT` and `CHAT_SYSTEM_PROMPT` (highest impact).**
   - Cutting planner input tokens from ~970 to ~350–450 tokens removes >50% of cold CPU prefill time (the dominant cost in the 74–97.5 s cold requests) and lowers warm prompt processing when prefixes miss.
   - _Gate note:_ `apps/desktop/resources/workers/flex-model-prompts.cjs` is SHA-256 hash-bound by `scripts/check-flex-phase7.ts`; any prompt edit requires re-running `pnpm eval:flex-model:phase7:measure` and re-attesting `evals/flex-model/phase0-quality/real-qwen.latest.json`.
2. **Optional KV cache quantization (`cacheTypeK: 'q8_0'`, `cacheTypeV: 'q8_0'`).**
   - Halves KV-cache memory overhead, reducing peak RSS from `2,850 MiB` and unlocking dual sequences (`sequences: 2`, separate `plan` + `chat` KV caches) on `balanced` (12–24 GiB) machines without prefix cache eviction on alternating chat/plan turns.
   - Benchmark accuracy impact on `evals/flex-model/phase0-quality/` before making it default.
3. **Optional background warmup + cached integrity check (`size:mtimeMs`).**
   - Skipping the full 1.28 GB SHA-256 read (~1.58 s) when `size` and `mtimeMs` match a verified record (while keeping full SHA-256 on first install, updates, or manual verify) and pre-warming the worker on idle after the user opens the assistant cuts perceived first-request latency.
4. **Tiered routing architecture.**
   - Keep **RemindCore Next** (<2 ms, offline, zero-dependency, Apache/MIT-clean) as the primary fast path for deterministic commands and contextual routing.
   - Reserve a compact local LLM (e.g., `LFM2.5-1.2B-Instruct` or prompt-compressed `Qwen3-1.7B`) strictly for unrecognized phrasing, ambiguous clauses, and offline conversation.
   - Keep optional user-configured online AI for high-complexity requests when connected.
5. **Tighten `evals/flex-model/phase0-quality/` assertions.**
   - Add explicit `kind` assertions (`answer`, `clarification`, `offline-limit`, `refusal`) and false-refusal checks so regressions like `chat.general-study-advice` (`kind: "refusal"`) and `chat.offline-current-fact` (`kind: "clarification"`) fail loudly instead of passing on keyword overlap alone.

## Measured Local Benchmark Results (`node-llama-cpp 3.20.0`, Linux x64 CPU, 3 threads)

Measured on this environment against `evals/flex-model/phase0-quality/cases.json` using strict JSON grammar and `cleanPlanOutput()` / envelope `kind` validation (`plan` + `chat` subset of 8 cases unless noted):

| Model                                       | File size | Peak RSS          | Cold TTFT         | Warm TTFT       | Prefix-cache reuse? | Grounding / `kind` score     |
| ------------------------------------------- | --------- | ----------------- | ----------------- | --------------- | ------------------- | ---------------------------- |
| `Qwen3-1.7B-Q4_K_M` (full prompt, 849 tok)  | `1.28 GB` | `2,763 MiB`       | `23.0 s`          | `1.4–1.8 s`     | Yes                 | `10/12` (legacy report)      |
| **`Qwen3-1.7B-Q4_K_M` (compact, ~359 tok)** | `1.28 GB` | `2,640–3,142 MiB` | **`10.3–11.0 s`** | **`0.9–1.8 s`** | **Yes**             | **`7/7` chat, `9/12` total** |
| `LiquidAI/LFM2.5-1.2B-Instruct-Q4_K_M`      | `698 MiB` | `1,431–1,510 MiB` | `7.6 s`           | `7.4–8.1 s`     | No (re-prefills)    | `2/8`                        |
| `unsloth/Qwen3.5-0.8B-Q4_K_M`               | `508 MiB` | `1,360–1,691 MiB` | `7.6 s`           | `5.2–8.6 s`     | No (re-prefills)    | `0/8` (broken `{` opening)   |

### Decision

Keep **`Qwen3-1.7B-Q4_K_M`** as the pinned optional fallback. Although `LFM2.5-1.2B-Instruct` and `Qwen3.5-0.8B` are smaller and use ~45–50% less RAM, `node-llama-cpp 3.20.0` re-prefills hybrid SSM/DeltaNet states on every turn (`5–8 s` warm TTFT vs `0.9–1.8 s` for Qwen3), and both scored poorly on strict grounded JSON extraction (`2/8` and `0/8`). Compressing Qwen3's prompts cut cold planner TTFT by **>53%**, fixed both chat `kind` bugs (`chat.general-study-advice` no longer falsely refuses and `chat.offline-current-fact` returns `offline-limit`), and kept `7/7` chat cases passing.

## Recommended Next Steps

1. Re-run `pnpm flex:quality:phase0` on Windows/macOS reference hardware after these prompt and `balanced`-tier dual-sequence changes to re-attest `evals/flex-model/phase0-quality/real-qwen.latest.json`.
2. Re-evaluate `LFM2.5-1.2B-Instruct`, `LFM3-1.7B`, and `Qwen3.5` once newer `node-llama-cpp` releases support persistent prefix caching for hybrid architectures and fix GBNF opening syntax for `Qwen3.5`.
3. Preserve an Apache-2.0 option alongside any LFM-licensed model so downstream commercial distributors are never blocked by the \$10M revenue threshold.
