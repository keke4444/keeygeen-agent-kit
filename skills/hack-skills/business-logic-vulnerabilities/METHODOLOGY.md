# Business Logic Vulnerability Testing Methodology

> Companion to [SKILL.md](./SKILL.md) and [CHECKLIST.md](./CHECKLIST.md). Distilled from real-world payment / captcha / authentication / data-exposure logic flaw cases and live Java code-audit walkthroughs.

What sets business logic vulnerabilities apart from classic injection / overflow bugs is that **there is no fixed signature, automated tools almost never find them, and detection depends on the tester's deep understanding of the target business and on experience**. This methodology provides a repeatable, searchable, engineering-grade process that compresses "hunting by feel" into "following the map".

---

## 0. Why this methodology

Business logic vulnerabilities generally have four traits:

- **Hard to find black-box**: weak regularity, demanding preconditions (session cookie dependency, specific login state, specific business transition); scanners are nearly useless.
- **Manual by necessity**: every class is tightly coupled to a concrete business (payment, refund, registration, lottery); moving to another system means understanding it from zero.
- **Code audit is painful but effective**: black-box testing cannot reach every API; reading code alone loses the business context; both must be done together.
- **Seeing the symptom is only the start**: a single 200/302/`success:true` proves nothing; go back to the business and reason whether "this is how it was supposed to behave".

So the core of this methodology is **5 phases + 1 index table**, and each phase answers "what to do / what not to do / what counts as an anomaly".

---

## 1. Five-Phase Workflow

```
┌─────────────────────────────────────────────────────────────────┐
│ PHASE 1: Business Modeling                                      │
│   Business modeling: read the target product as a state machine │
│   ├── Role list (admin / user / vip / guest / internal caller)  │
│   ├── Resource list (order / balance / coupon / points / VIP)   │
│   ├── Status fields (paid / unpaid / refunded / shipped)        │
│   └── Key money/asset flows (who pays, who receives, who voids) │
└────────────────────────────┬────────────────────────────────────┘
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│ PHASE 2: State Machine & Data Flow Analysis                     │
│   State machine / data flow: who decides each step's state?     │
│   ├── Walk the happy path end to end                            │
│   ├── Capture every redirect request + response                 │
│   ├── Mark which fields are "sent by the frontend" vs "server"  │
│   └── Find tokens / order_id / coupon_id / status reused        │
└────────────────────────────┬────────────────────────────────────┘
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│ PHASE 3: Attack Surface Classification                          │
│   Attack surface: use a 5×N matrix instead of intuition         │
│   ├── 5 operation classes: parameter tampering / flow skipping  │
│   │   / replay / concurrency / identity substitution            │
│   └── N modules: register / login / recovery / payment / order  │
└────────────────────────────┬────────────────────────────────────┘
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│ PHASE 4: Checklist-Driven Testing                               │
│   Retest item by item against CHECKLIST.md; each entry carries  │
│   "why it breaks + how to retest"                               │
└────────────────────────────┬────────────────────────────────────┘
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│ PHASE 5: Human Judgement & Reporting                            │
│   Human judgement: does the server really accept it? Does the   │
│   business really gain?                                         │
└─────────────────────────────────────────────────────────────────┘
```

---

## 2. Phase 1: Business Modeling

> The essence of business logic vulnerabilities: **without understanding the business function, you cannot find the weak points.**

### 2.1 Role enumeration

Not only the roles switchable in the UI — list every role that appears in **code audit / captured responses / error output**:

```text
guest               How far can you get without logging in
user (normal)       What can you do after binding a phone number
vip / paid          List of privileged endpoints for paying users
admin / super       Admin features and admin URL paths
internal / cron     /api/internal/* paths that "should not be internet-reachable"
third-party caller  Endpoints invoked by webhooks, callbacks, contracted parties
```

**Field note**: many Java Web projects rely only on `if (user.role == "admin")` to switch pages, with **no Filter and no global Spring Security interception**. That means every `/teacher/*` style URL that "should only be reachable by a specific role" can be fetched by a guest with a plain GET. Such systems should be treated as unauthenticated by default on every page that is not a login page.

### 2.2 Resource and asset inventory

List every field involving "money, points, stock, VIP duration, coupons, invite codes, personal privacy":

```text
amount / total / price / discount_amount / shipping_fee
balance / points / coupon_balance / gift_card_balance
quantity / stock / max_per_user
vip_level / vip_expire_at / membership_status
real_name / id_card / phone / email / avatar
```

Any asset field that is **visible in the frontend but modifiable through the request body** is attack priority P0.

### 2.3 Money / privilege flow

```
Payment flow:            Refund flow:
  user → pay → order      order → refund → user
                          (can the money flow back without returning the goods?)

VIP flow:                Invitation flow:
  user → pay → vip(time)  inviter ← reward ← invitee_register
                          (can an invitee register itself to farm commissions?)
```

Reference: payment attack surface diagram in 8.Logic-Vulnerability.pdf page_00009:

- **Order**: price tampering / negative values / stock conflicts / buying with zero stock / changing the order amount
- **Checkout**: coupon reuse / intercept and change amount or payment method / forged brushing
- **Payment**: forging third-party confirmation / stealing payment information
- **Return**: bypassing merchant or product-type restrictions
- **Receipt**: bypassing customer confirmation

---

## 3. Phase 2: State Machine and Data Flow

### 3.1 Three-step method (standard triage flow)

From logic-vulnerability-checklist.pdf page_00003:

```
1. Map the flow        Have a real account walk the whole happy path, Burp capturing throughout
2. Find controllable steps  Ask at every step: is this step's state sent by the frontend,
                       or determined independently by the server?
3. Tamper and replay   Change exactly one variable and diff the response against the original
```

### 3.2 Server-side vs client-side fields

Classify every captured request:

| Field type | Example | Risk |
|---|---|---|
| Server must validate strictly | `price`, `amount`, `quantity`, `user_id`, `vip_level`, `payment_status` | P0: modifiable from the frontend = vulnerability |
| Server recomputes | `total = sum(items.price * items.qty)` | Check whether the backend trusts the total sent by the frontend |
| Server treats as a hint only | `currency_display`, `ui_theme` | Usually not a vulnerability |
| Client-side pseudo-state | `success:true`, `error_code:1`, `is_paid:1` | P0: changing the response can affect downstream business |

**Real case** (8.Logic-Vulnerability.pdf page_00022/page_00023): in a phone number change scenario the server returns `{"error_msg":"old password incorrect","error_code":99999,"success":false}`; the attacker rewrites the response to `{"success": true,"error_code": 1}`, the frontend "lets it through as soon as it sees success", and the password check is bypassed to rebind the phone number. **The root cause is the client over-trusting the status field in the server response**; the server must independently persist whether this user has passed password verification.

### 3.3 Cross-step data tracking

Find every identifier that is **reused across steps**:

```
order_id     Is it the same one from order placement → payment → shipment → after-sales? Can it be substituted?
coupon_id    Is it re-validated at every step: applying the coupon, submitting the order, paying?
auth token   Password reset token / email verification token / invite token: expiry, single-use, bound to session?
session_id   Is the session reissued at login? Is it revoked after changing email / password?
nonce        Is there an anti-replay parameter? Does the server actually reject a repeated nonce?
```

logic-vulnerability-checklist.pdf page_00011 gives a classic example: the password reset URL `resetpassword.php?id=MD5` — if the auth value is an md5 produced by PHP's `rand()` on older Windows builds (max value 32768), the attacker can locally enumerate 0~32768 and precompute the full md5 dictionary, **effectively killing the entire password recovery mechanism**.

```php
$a=0; for ($a=0;$a<=32768;$a++){ $b=md5($a); echo "\r\n"; echo $b; }
```

---

## 4. Phase 3: Attack Surface Matrix

Split the attack surface into a two-dimensional "operation × business module" table; every cell has a fixed test recipe:

|   | Registration | Login | Password recovery | Payment/Top-up | Discount/Points | Order | VIP/Membership | CAPTCHA | Privacy/Profile | Third-party/Callback |
|---|------|------|---------|----------|----------|------|---------|--------|-----------|-------------|
| **Parameter tampering** | Tamper token | Tamper user_id | Tamper email/phone | Tamper amount/quantity | Tamper face value/reuse | Tamper total | Tamper tier | Delete CAPTCHA field | Tamper user_id | Tamper callback url |
| **Flow skipping** | Skip CAPTCHA | Skip 2FA | Skip verification straight to password change | Skip payment to confirmation | Skip campaign window | Skip receipt | Skip payment, activate directly | Skip human check | Skip all manual review | Skip signature check |
| **Replay** | Replay registration | Replay login | Replay reset token | Replay payment callback | Replay coupon claim | Replay order placement | Replay top-up | Replay SMS trigger | Replay modification | Replay callback |
| **Concurrency** | Concurrent registration, same email | Credential stuffing | Race the token window | Double spend / concurrent payment | Double-redeem coupon | Oversell | Concurrent upgrade across clients | Concurrent CAPTCHA trigger | Concurrent profile edits | Concurrent callback trigger |
| **Identity substitution** | Change cookie to register as someone else | Broken-access-control login | Change phone number to receive someone else's code | Replace payee | Replace coupon claimer | Replace order owner | Replace vip user | Change phone number to receive code | Change user_id for cross-tenant access | Replace merchant ID |

**Usage**: walk the whole matrix at least once per project; whenever a test case comes to mind, tick the corresponding row in CHECKLIST.md.

### 4.1 Real-world cases mapped to the matrix

| Case | Matrix position | Source |
|------|---------|------|
| Delete the `prizeIdList` field to buy for 0 | Parameter tampering × Payment | 8.Logic-Vulnerability.pdf page_00010 (Keep running campaign) |
| `quantity:0.02` for half price | Parameter tampering × Order | 8.Logic-Vulnerability.pdf page_00011 (store) |
| `quantity=999999999` integer overflow wraps to zero | Parameter tampering × Payment | 8.Logic-Vulnerability.pdf page_00008 |
| Burp Turbo Intruder `concurrentConnections=30` bypasses SMS rate limit | Concurrency × CAPTCHA | 8.Logic-Vulnerability.pdf page_00016 |
| Delete `JSESSIONID` to reset CAPTCHA attempt count | Parameter tampering × CAPTCHA | 8.Logic-Vulnerability.pdf page_00017 |
| Change response `success:false → true` to bypass phone number change | Parameter tampering × Privacy | 8.Logic-Vulnerability.pdf page_00022 |
| Enter a wrong ID card so review rejects, then repeatedly re-edit the real name | Flow skipping × Privacy | 8.Logic-Vulnerability.pdf page_00029 |
| Packet capture reveals `previewPullUrl: *.flv` direct link to download VIP assets | Parameter tampering × VIP | 8.Logic-Vulnerability.pdf page_00032 |
| Multi-device concurrent subscription to claim the new-user discount | Concurrency × VIP | logic-vulnerability-checklist.pdf page_00012 |
| Cookie substitution for horizontal/vertical broken access control | Identity substitution × Privacy | Classic Java Web auth audit case |
| `..//` path truncation bypasses Filter | Flow skipping × Login | Java Filter path normalization flaw |
| `;` semicolon truncation of Servlet path bypasses Filter | Flow skipping × Login | Servlet getRequestURI does not normalize |
| Duplicate rows in the `sys_menu` table leave residual permissions | Identity substitution × VIP | RBAC data consistency audit |
| `host_scan.py` Host collision | Business modeling × Third-party | Internal asset discovery field work |

---

## 5. Phase 4: Checklist-Driven Testing

During actual testing, open [CHECKLIST.md](./CHECKLIST.md) and **work top to bottom by business module**; for every item ask:

1. **Why does it break**: the root cause of this checklist item (frontend validation, missing state machine, concurrency race, missing signature, …)
2. **How to retest**: down to the Burp steps / payload / expected response, precise enough that another person can reproduce it from the description

Every item in CHECKLIST.md already carries both columns, so this section does not repeat them.

### 5.1 Tooling best practices

| Work | Recommended tool | Note |
|------|---------|------|
| Capture / replay | Burp Suite Repeater | Essential |
| Concurrency races | Burp Turbo Intruder / Repeater Group "Send in parallel" | Appears repeatedly in the courseware |
| Credential stuffing | Burp Intruder + wordlist | A 4-digit numeric CAPTCHA is fully enumerable in 5 minutes |
| Host collision | `python3 host_scan.py -d target.com -t 100` | github.com/AlphaSec/host_scan |
| OCR CAPTCHA | tesseract | Weak CAPTCHAs are readable |
| Java code audit | IntelliJ IDEA + Find in Path for `Filter`, `@PreAuthorize`, `request.getRequestURI` | Standard kit for Spring/Servlet auth audit |
| Database consistency check | Navicat | Verify "deleted in the frontend, still in the database" |
| Automated signature brute force | Local PHP/Python `for $i = 0..32768: md5($i)` | Weak-random token → full enumeration |

---

## 6. Phase 5: Human Judgement

> A 200 does not mean you hit a vulnerability.

### 6.1 Three key follow-up questions

After triggering each suspected vulnerability, **ask yourself these three things before writing the report**:

1. **Did the business actually gain anything?**
   - Example: the response says `success:true` but the profile page shows no order → does not count
   - Example: the coupon is claimed but the server re-validates at order submission and rejects it → does not count
   - Only "membership duration really increased / someone else's money was really charged / data really came back that should not have" counts as proof

2. **Is it a technical success or a business success?**
   - A 0.019 yuan top-up actually charges 0.01 but the wallet really gains 0.02 → business success (8.Logic-Vulnerability.pdf page_00013)
   - The flv direct link is captured but carries token/Referer checks so VLC cannot play it → technical success only; keep testing to see whether the signature can be bypassed

3. **Is it reproducible?**
   - Concurrency: at least 3 of 5 retests must succeed to count as stable
   - Integer overflow: may crash the server, so **written authorization is required** before firing (8.Logic-Vulnerability.pdf page_00008)

### 6.2 Do not mistake a feature for a vulnerability

Business logic vulnerability practice repeatedly stresses one criterion:

> "The criterion for a valid vulnerability is: the value of the benefit obtained > the cost of buying it normally on its own."

Example: discovering you can "pay 1 yuan for a trial, then pay 99 yuan to upgrade to VIP" → that is the designed membership upgrade path, not a vulnerability.
The real vulnerability is: "concurrent price-difference top-ups from multiple clients → VIP duration credited multiple times" → N times the benefit for a single price-difference payment.

### 6.3 Legal boundaries

8.Logic-Vulnerability.pdf page_00001 / page_00002 states the legal red lines very concretely; **every team should read it through during training**:

- Network Security Law Art. 22: prohibits any form of network intrusion, interference, data theft, and the provision of tools/methods
- Network Security Law Art. 38: strictly prohibits unlawfully obtaining, selling, or providing citizens' personal information
- Criminal Law Art. 285 + Amendment 7: unlawful control or data acquisition with serious circumstances is punishable by up to seven years; providing intrusion tools, or knowingly supporting another's crime, is treated as an accomplice

Operational floor:

- Written authorization is mandatory (with explicit target system scope, time window, and data types that may be touched)
- Do not touch/store/transmit any real citizen personal information (never use a real person's ID card to retest identity-verification vulnerabilities)
- Test tools must not be "designed specifically for intrusion" (also review script provenance, stated purpose, and whether it is publicly listed as malware)
- Get a second confirmation before triggering integer overflow / resource exhaustion vulnerabilities, to avoid service downtime

See the compliance checklist in 8.Logic-Vulnerability.pdf page_00001:

```
□ Test activity involved no unauthorized system access or data extraction
  why: violating Network Security Law Art. 22 and Criminal Law Art. 285 may constitute a crime
  verify: check authorization letter scope / target system list / data collection logs

□ Tools used are not designed specifically for intrusion or unlawful control
  why: Criminal Law Art. 285 amendment prohibits providing tools designed for intrusion
  verify: review tool origin / stated purpose / whether publicly listed as malware

□ No citizen personal information is touched, stored, or transmitted
  why: Network Security Law Art. 38 prohibits unlawful acquisition or provision of personal information
  verify: audit test data samples / database query records / exported file contents
```

---

## 7. Quick Reference: A One-Page Decision Tree

```text
When you see a new endpoint / new business flow, ask questions in this order:

Q1  Does this step's key state field (amount, user identity, order status, permission) go through the frontend?
    └── Yes → tamper with it, parameter tampering P0
        └── No luck → Q2
        └── Success → apply the three follow-ups in 6.1, write the report

Q2  Can you skip this step and jump straight to the next one?
    └── Is there a backend Filter / middleware doing global checks?
        └── No → hit the next URL directly (classic Java Web flaw: Servlet page switching with no Filter)
        └── Yes → try ../ truncation (Filter path normalization flaw) or ; semicolon truncation (getRequestURI not normalized)
        └── Neither → Q3

Q3  Can you break the limit through concurrency?
    └── Rate-limited endpoint → Burp Turbo Intruder concurrentConnections=30
    └── Single-use endpoint → double spend, double coupon claim, double subscription
        └── Neither → Q4

Q4  Can you change identity?
    └── Cookie substitution: low-privilege cookie fails, admin cookie works → broken access control
    └── user_id substitution: change the uid in the request to get someone else's data → horizontal broken access control
    └── Replace the payee: change username to charge someone else → user substitution attack (checklist.pdf page_00017)
        └── Neither → Q5

Q5  Can you replay?
    └── Payment callback signature check? No → replay succeeds → duplicate shipment
    └── Password reset token single-use? No → repeat password change
        └── Neither → Q6

Q6  Can you modify the response?
    └── Does the client only look at the success/error_code fields?
    └── In Burp change response success:false → success:true and see whether the frontend lets it through
        └── Neither → treat this endpoint as trustworthy for now, move to the next one

Q7  Still no ideas → back to PHASE 1, re-read the code for the business you did not understand
    └── Find in Path: Filter / @PreAuthorize / request.getRequestURI / sessionAttribute
    └── Look for database consistency problems (e.g. duplicate sys_menu rows leaving permission revocation ineffective)
```

---

## 8. References

- [SKILL.md](./SKILL.md) — business logic vulnerability attack playbook (English)
- [SCENARIOS.md](./SCENARIOS.md) — detailed scenarios for payment precision / races / CAPTCHA / password recovery / enumeration (English)
- [CHECKLIST.md](./CHECKLIST.md) — checkable items grouped by business module (bilingual)
- Distillation source material (external, not stored in the repository):
  - Business logic vulnerability audit course recordings
  - Business logic vulnerability PDF textbooks and checklist textbooks
  - Distillation pipeline scripts: hosted under the `scripts/` directory of the yaklang-ai-training-materials repository, including `distill-vuln-videos-by-omni.yak` / `distill-vuln-pdfs-by-omni.yak` / `aggregate-vuln-dumps.yak` / `distill-business-logic-vuln-videos.yak` / `aggregate-distill-topics.yak` / `clean-distill-buckets-by-llm.yak`.
