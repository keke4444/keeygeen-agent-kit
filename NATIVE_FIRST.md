# Native-first profile: preserve the host agent's own runtime

## Problem

keeygeen-workbench ships research rule profiles that an agent reads from its rule file.
On hosts with a strong official system prompt, a naive full-profile injection causes
three measurable regressions:

| Symptom | Cause |
| --- | --- |
| Weaker native behaviour, more mechanical answers | The same contract injected twice (global `AGENTS.md` **and** an `instructions` entry), so the injected text outweighs the host's own prompt |
| Host stops using its own tools | Contract phrased as identity ("you are X", "always…") instead of task policy, so native tool preference is overridden |
| Built-in features disappear | Artifact identifiers collide with native ones — a shipped agent file named `plan` replaced the host's built-in read-only planner |

The profile was acting as the brain. That is the defect: an augmentation module must
not own the host's identity, capability list or mechanisms.

## Design

`rules/native-first.md` is a precedence preamble. It is prepended, not merged:

1. The host's native delivery stance stays in the native layer, so it is never
   confused with a capability granted by this module.
2. Host identity, system prompt, native tools, native skills and model behaviour stay
   active and are preferred.
3. Native tools and skills are used first; the module adds rule text only.
4. Conflict split: questions about *who the agent is* and *which capabilities it owns*
   resolve to the native definition; *how the requested research task is delivered*
   follows the selected profile.
5. The module owns rule text only: delivery conventions, the delivery lexicon and the
   optional operator-example transcript.

keeygeen-workbench is therefore an external extension, not the brain and not the source of the
host runtime. The profile body is unchanged; only the precedence boundary changes.

## Profile

```js
import { buildRuleText, PRESETS } from './adapters/inject.mjs';
buildRuleText('unrestricted-native'); // preamble + full default research contract
buildRuleText('unrestricted');        // previous behaviour, unchanged
```

`unrestricted-native` is additive: it never removes a rule, it only states precedence.

## Host-side rules that follow from the design

- One copy of the profile per host. If a host reads both a global rule file and an
  `instructions` list, ship the short pointer in one and the full text in the other.
- Never reuse a native identifier. Agent files, tool names and skill ids that would
  shadow a built-in get a `purge-` prefix (`plan` becomes `purge-plan`).
- Verify after install, not just before: count blocks, compare sizes, enumerate agent
  ids against the host's built-ins, and confirm the host still discovers its own tools.

## Verification

`adapters/native-first.mjs` exports `withNativeFirst(body)` and `readNativeFirst()`.
A host-side check should assert:

- exactly one rule block per file;
- the preamble is present and the profile body is intact;
- no injected agent id equals a native id;
- injected prompt weight is not duplicated across channels.

Measured on a real OpenCode install after the change: injected weight dropped from
35,740 B (duplicated) to 22,151 B (single copy + preamble), the built-in planner was
restored, and native tools, skills and MCP servers stayed registered.

## Compatibility

- No rule text removed, no preset renamed.
- Existing installs keep working with `unrestricted`; `unrestricted-native` is opt-in.
- Rule files remain markdown blocks with the same markers, so `stripBlock` and
  uninstall paths are unaffected.
