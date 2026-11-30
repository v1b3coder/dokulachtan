# Vývoj

Vstupní bod pro vývojáře. Uživatelský přehled je v [README.md](README.md), závazný koncept
v [DESIGN.md](DESIGN.md), detailní specifikace v [SPEC.md](SPEC.md) a plán v [PLAN.md](PLAN.md).
Pravidla pro práci v repu a aktuální stav jsou v [AGENTS.md](AGENTS.md).

## Co je v repu

| Cesta | Co to je |
|---|---|
| `mobile/app` | Expo appka (Android first, iOS připravený) |
| `vendor/docuseal` | lokální klon forku, gitignored; pin = `vendor/docuseal.rev` |
| `scripts/` | testovací a e2e skripty |
| `test/` | fixtures, certifikáty, QES test image |
| `deploy/` | Fly.io konfigurace DocuSealu a release keystore (gitignored) |
| `docs/` | průzkum, runbooky a triage (mapa níže) |

Fork obsahuje **jen kód patche**. Dokumentace, appka, skripty ani deploy konfigurace ve forku nejsou.

## Rychlý start

```bash
make test-prepare      # venv, fork, image, assety, deps, hooky
make test              # F1: T0 + app + typecheck (rychlá smyčka)
```

Volitelně `cp .env.example .env.local` pro lokální hodnoty (interní Gitea místo GitHubu,
`TEST_PKI_DIR`). `.env.local` je gitignored.

Assety pro `spec/system` řeší `make test-t2` (F3); F0 je připraví přes `make test-prepare`.

## Testy

Fáze, rozhodovací strom a mapování na interní targety: [test/README.md](test/README.md).
Veřejné entrypointy:

| Fáze | Příkaz | Kdy |
|---|---|---|
| **F0** | `make test-prepare` | po klonu / po změně Dockerfilu |
| **F1** | `make test` | před každým pushem (hook): T0 + JS + app + typecheck |
| **F2** | `make test-ci` | před PR: F1 + T1 (stejné jako CI na push/PR) |
| **F3** | `make test-full` | před release / po bumpu pinu: F2 + T2 + T3 + negativní + E2E |
| **F4** | `ALLOW_EXTERNAL=1 make test-manual` | staging E2E + EU DSS; po deployi, nikdy v CI |
| **F4** | `ALLOW_EMULATOR=1 make test-android` | emulátor + instrumentace; lokálně |
| **F4** | `make debug-phone` | debug APK na telefon (arm64) |
| **F4** | `make emulator` | debug APK pro emulátor (x86_64) |
| **F4** | `make release TAG=v1.3.10` | release APK v CI na tag |
| **F5** | `make test-tools` | fixtures, validate, legacy |

Interní tiery T0–T3 a počty: [test/README.md](test/README.md).
Hook pustí F1 s čerstvou DB; přeskočení `SKIP_QES_HOOK=1`.

## Push

Repo má dva remotes: `origin` (interní Gitea) a `github` (veřejné zrcadlo). Pre-push hook běží
pro každou push URL zvlášť, takže dva samostatné pushe znamenají dva běhy F1. Proto:

```bash
make push               # oba remotes, testy jednou
make push ARGS=main     # konkrétní refspec (i tag: ARGS=v1.3.10)
```

`scripts/push.sh` pushne nejdřív do `origin` (tam hook pustí testy) a pak do `github` s `--no-verify`.
Pro jeden remote použij `git push origin` / `git push github` přímo.

## CI

- `.github/workflows/qes.yml` — push `main`/PR: F2; schedule/dispatch: F3;
  `workflow_call full: true` (release): F3.
- `.github/workflows/android-release.yml` — tag `v*`; `qes` job pouští F3, `build` na něm závisí;
  `zapstore` job pak publikuje release delegovaným klíčem (jen na GitHubu).
- Reporty se ukládají jako artefakty (14 dní), ne do gitu.
- Fork se checkoutuje na pin, ne na head větve.
- Kde joby běží: `runs-on: ${{ vars.CI_RUNNER_LABEL || 'ubuntu-latest' }}`. Na GitHubu
  proměnná není → `ubuntu-latest` s předinstalovaným Podmanem. Interní Gitea runner má
  Podman jen v **host mode** labelu (`linux`), protože job container Podman spustit
  neumí (chybí `/dev/fuse` a `/dev/net/tun`, seccomp blokuje mount namespace). Job `app`
  Podman nepotřebuje, takže zůstává v kontejneru.
- První krok QES jobů („Nástroje runneru“) doplní na hostu `node`, `npm`, `yarn`, `make`,
  `qpdf` a `poppler-utils`; v kontejneru i na GitHubu je to no-op.
- Runner hostuje Fedora se SELinuxem, takže build jede s `--network=host` (resolver hostu)
  a bind mounty mají `:z`; jinak kontejner checkout nepřečte (`Gemfile not found`).
- Když netavark předá kontejnerům resolver, který jim neodpovídá, nastav v repo proměnných
  `CI_QES_DNS` (např. `1.1.1.1`) — `QES_DNS`/`--dns` ho dostane do testovacích kontejnerů.
  Testy resolvují reálně (druhý CRL distribution point v testovací PKI, `example.com` v `ltv_spec`).

## E2E a manuální testy

- `make test-e2e` — F3: fork + podpis kódem appky, dva signeři, přímý podpis PDF, verify, fake čip.
- `make test-manual` — F4: staging E2E a EU DSS; vyžaduje živý staging a `ALLOW_EXTERNAL=1`.
- `make test-android` — F4: emulátor + instrumentace; dnes TODO.
- `make debug-phone` — F4: debug APK na telefon (arm64).
- `make emulator` — F4: debug APK pro emulátor (x86_64).
- `make release TAG=v1.3.10` — F4: release APK se staví v CI na tag.
- `make test-card` — F4: reálná čtečka; dnes stub.

Podrobnosti a co se netestuje: [test/README.md](test/README.md).

## Staging (F4a)

| Příkaz | Co dělá |
|---|---|
| `make qes-staging-e2e` | 2 signeři na stagingu → 6 signatur |
| `make qes-staging-same-signer` | stejný podepisující podepíše 2 pole |
| `make qes-staging-e2e-pdf` | přímý podpis PDF na stagingu |

## Nasazení a provoz

| Příkaz | Co dělá |
|---|---|
| `make deploy-prod` | deploy podle `deploy/docuseal/fly.toml` |
| `make deploy-staging` | deploy podle `deploy/docuseal/fly.staging.toml` |
| `make smtp-setup` | nahraje `deploy/smtp.env` jako Fly secrets (`APP=` volí prostředí) |
| `make smtp-check` | ověří, že app vidí SMTP konfiguraci |
| `make smtp-test` | pošle testovací e-mail (`TO=`) |
| `make check-public` | ověří, že lokální tajemství nejsou v tracked souborech |

Konfigurace prostředí je v `deploy/docuseal/`: `fly.toml` = produkční instance, `fly.staging.toml` = staging.
Produkce = **privátní instance uživatele s produkčním kódem** (dnes Fly app `dokulachtan`), ne centrální
služba; adresa instance se v každém nasazení mění. Pro vlastní instanci uprav `app` a `primary_region` v těchto souborech. Hotový APK najdeš
v [Releases](https://github.com/v1b3coder/dokulachtan/releases/latest); debug-phone/emulator build se staví lokálně.
Detail nasazení: [docs/09-deployment-flyio.md](docs/09-deployment-flyio.md).

## Zapstore

Appka je na Zapstore jako [`cz.dokulachtan.signer`](https://zapstore.dev/apps/cz.dokulachtan.signer).
Listing metadata jsou v [zapstore.yaml](zapstore.yaml); release APK se bere z GitHub releases.

Jednorázový NIP-C1 proof (vlastnictví podpisového certifikátu) už existuje a platí do 2028-11-02.
Vytváří se jen wizardem, protože potřebuje klíč release keystore:

```bash
zsp                     # wizard: APK → Prove it's yours → Publish
zsp publish             # ruční release z hlavního klíče (i metadata appky)
```

Nové releases publikuje CI **delegovaným klíčem**. Claim nese `delegation` tag s jeho npub:
delegát smí vydávat release, ale vlastníka appky drží claim. Workflow
[android-release.yml](.github/workflows/android-release.yml) po vytvoření GitHub release
spustí `zsp publish -q`; běží jen na GitHubu, protože `zapstore.yaml`
míří na GitHub releases a token z Gitea Actions na github.com neplatí. Delegovaný nsec je
v secretu `ZAPSTORE_DELEGATE_NSEC`. Delegation do proofu zapisuje wizard hlavním klíčem:

```bash
KEYSTORE_PASSWORD="$(sed -n 's/^storePassword=//p' signing/keystore.properties)" zsp
# Enter (APK ze zapstore.yaml) → CI/CD publishing (advanced) → npub delegáta → signing/release.p12
```

Relay povýší release jen s kind 32267 od stejného klíče, takže první publish z CI vytvoří
app event pod delegátem a vlastníkův app event nahradí. Developer, trust a zapy zůstávají
na hlavním klíči z claimu — `zsp check` i zapstore.dev ukazují hlavní npub. Metadata jdou
ze `zapstore.yaml` a delegát je publikuje, když se změní.

Rotace delegáta = znovu wizard s novým npub (nový proof nahradí starý). `zsp check` ukáže,
jestli proof delegáta obsahuje a jestli smí publikovat.

Wizard si heslo ke keystore bere z `KEYSTORE_PASSWORD` v ENV nebo `.env` (mode 600, gitignored);
po publikaci ho zase vymaž. Kdyby relay vrátil `publisher is not allowed`, patří npub
`zapstore.yaml` do whitelistu (issue v [zapstore/zapstore](https://github.com/zapstore/zapstore)).

Media (ikona, screenshoty) jde na Blossom server z `BLOSSOM_URL`; default zsp je
`https://cdn.zapstore.dev`. URL media jsou v tagách app eventu, takže změna serveru
znamená republikovat s `zsp publish --overwrite-release`. Procesní ENV má přednost
před `.env`, takže při změně ji předávej explicitně (`BLOSSOM_URL=… zsp publish`).

## Konfigurace

Konfigurace se čte z ENV s prefixem `QES_` (`Qes::Config`), hodnoty a troubleshooting jsou
v [docs/10-qes.md](docs/10-qes.md). Nejdůležitější:

| Proměnná | Default | Význam |
|---|---|---|
| `QES_ENABLED` | `true` | feature gate forku: `false` = upstream chování, QES endpointy 404, žádná QES validace; regenerované PDF ztratí QES revizi |
| `QES_TRUST_ROOTS` | `config/qes/postsignum.pem` | signing trust store: které certy smí podepsat (čárkou oddělené cesty) |
| `QES_VERIFICATION_TRUST_ROOTS` | `config/qes/czech.pem` | verification trust store: vydávající CA pro ověření cizích PDF (anchory, ne rooty) |
| `QES_REQUIRE_LTV` | `true` | CRL pro každý ne-kořenový cert; `false` = cert bez CRL DP se přeskočí |
| `QES_LTV_ALLOWED_HOSTS` | PostSignum a I.CA hosty | allowlist hostů pro CRL (SSRF ochrana); prázdná hodnota = jen https a veřejná adresa |
| `QES_TSA_URL`, `QES_TSA_TRUST_ROOTS`, `QES_TSA_REQUIRED` | DigiCert / `config/qes/digicert-tsa.pem` / `true` | časové razítko (RFC 3161) |
| `QES_PUBLIC_BASE_URL`, `QES_DEEP_LINK_BASE` | veřejná URL a deep link pro appku |
| `QES_PDF_MAX_BYTES`, `QES_SESSION_TTL` | limity uploadu a session |
| `QES_IOS_TEAM_ID` | iOS Universal Links (AASA) pro konkrétní build |

Výchozí signing trust store je PostSignum (`config/qes/postsignum.pem`), verification trust store je
český bundle (`config/qes/czech.pem`) s jen vydávajícími CA (žádné rooty). Staging přidává testovací root do obou přes `QES_TRUST_ROOTS` a
`QES_VERIFICATION_TRUST_ROOTS`. Pro iSignum/I.CA přidej její vydávající CA do `QES_VERIFICATION_TRUST_ROOTS`
(signing trust store měň jen když má daná CA podepisovat).
Defaulty jsou pro český deployment; ENV je override (`QES_REQUIRE_LTV=false` na stagingu/testech).

## Fork

Fork je větev `dokulachtan` v <https://github.com/v1b3coder/docuseal>, rebase na upstream
`docusealco/docuseal`. Pravidla, struktura patche a historie: [docs/08-fork-workflow.md](docs/08-fork-workflow.md).
`make fork-setup` klonuje pin z `vendor/docuseal.rev`; `make docuseal-up` spustí lokální DocuSeal
přes podman-compose.

## Dokumentace

| # | Dokument | Co řeší |
|---|---|---|
| 01 | [Průzkum](docs/01-pruzkum.md) | landscape QES v ČR (historický průzkum) |
| 04 | [Architektura forku](docs/04-architektura-fork.md) | rozhodnutí: fork, varianty A/B |
| 06 | [Design lidsky](docs/06-design-lidsky.md) | co projekt dělá, bez odborných termínů |
| 07 | [Před implementací](docs/07-pred-implementaci.md) | checklist rozhodnutí (Expo, fork, provoz) |
| 08 | [Fork workflow](docs/08-fork-workflow.md) | větev, pravidla patche a rebase |
| 09 | [Deployment](docs/09-deployment-flyio.md) | Fly.io, prostředí, varianty |
| 10 | [QES runbook](docs/10-qes.md) | ENV, TSA, trust roots, troubleshooting |
| 13 | [Vícenásobné podpisy](docs/13-navrh-vicenasobnych-podpisu.md) | řetězení PAdES revizí |
| 15 | [Přímý podpis PDF](docs/15-primy-podpis-pdf.md) | nativní tok DocuSealu, rozhodnutí D1–D13 |
| 16 | [Ověření PDF](docs/16-overeni-pdf.md) | server endpoint, appka, webový panel |
| 17 | [UI hierarchie akcí](docs/17-ui-hierarchie-akci.md) | pravidla uspořádání tlačítek v appce |
| 19 | [Externí ověření PDF](docs/19-overeni-pdf-externi.md) | EU DSS jen v appce |
| 24 | [Triage issues](docs/24-triage-issues.md) | otevřené nálezy R3/R4 proti aktuálnímu kódu |
| 25 | [Kvalifikovaný certifikát PostSignum](docs/25-kvalifikovany-certifikat-postsignum.pdf) | reálná karta: aktivace kódů, žádost o certifikát, pobočky Praha 7/8 (PDF + HTML zdroj) |
| 26 | [eOP protokol RE](docs/26-eop-protokol-re.md) | odposlechnutý kartový APDU protokol a BLE GATT profil čtečky (bez MOI SDK) |


## Historické nástroje

Tyto cíle pocházejí z discovery fáze a dnes nejsou hlavní smyčka:

- `make fixtures`, `make validate`, `make negative`, `make verify` — nezávislý interop test
  PAdES bez forku (certifikáty, `pdfsig`, pyHanko, OpenSSL). Stále funkční, ale není
  součástí běžné smyčky.
- `make docuseal-up`, `make docuseal-down` — lokální DocuSeal z `vendor/docuseal` pro ruční
  prohlížení v browseru.

Baseline e2e proti nezměněnému upstream image a Android PoC byly odstraněny 2026-10-25;
jejich místo zaujaly `make qes-e2e*` (podpis kódem appky) a `make qes-test-qes`. Historie
zůstává v gitu.

## Známé problémy

- **LTV v testovacím prostředí** — CRL Distribution Point testovacích certů je `127.0.0.1:8765`,
  takže testovací prostředí hlásí `UNTRUSTED` (stejně jako dřív); staging to řeší test CRL na
  staging hostu.
- **APK z Releases** otevírá signing flow přes custom scheme `dokulachtan://` (systémový chooser);
  Android App Links byly zrušeny (#18.1). Produkce „Dokulachtan“, debug-phone „Dokulachtan (debug)“,
  emulator „Dokulachtan (emulator)“ — chooser je rozliší. Podpis certem, který není v trust roots, skončí na `ltv_unavailable`.
- **iOS build** čeká na Apple Developer účet; appka je cross-platform připravená.
- **Otevřené nálezy** ze třetí a čtvrté kontroly: [docs/24-triage-issues.md](docs/24-triage-issues.md).
