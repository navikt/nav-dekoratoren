# Bidra til Dekoratøren

Nav.no-teamet har det daglige ansvaret for Dekoratøren, men vi tar gjerne imot innspill, forslag og
PR-er fra andre! Denne dokumentasjonen beskriver hvordan du kan starte Dekoratøren lokalt, opprette
en sak i GitHub-repositoriet eller sende inn en pull request.

## Starte Dekoratøren lokalt

### 1. Klon Dekoratøren

```bash
git clone https://github.com/navikt/nav-dekoratoren.git
```

### 2. Sett opp NODE_AUTH_TOKEN med din egen PAT (Personal Access Token)

Noen av avhengighetene ligger i et privat containerregister. For å installere disse må du sette opp
en GitHub Personal Access Token (PAT).

1. Gå til [GitHubs token-innstillinger](https://github.com/settings/tokens) og opprett en ny PAT
   hvis du ikke allerede har en. Husk å inkludere scopet `packages:read` og autorisere `navikt` (
   Configure SSO → "Authorize navikt").

2. Gjør PAT-en tilgjengelig som `NODE_AUTH_TOKEN`:

I Terminal: `export NODE_AUTH_TOKEN=your-path-with-correct-scope`

Windows Powershell: `$env:NODE_AUTH_TOKEN="your-path-with-correct-scope"`

> Tips: Trinn 2 setter miljøvariabelen NODE_AUTH_TOKEN kun for den aktuelle Terminal- eller
> PowerShell-sesjonen. Hvis du ønsker å gjøre PAT-en permanent tilgjengelig, anbefaler vi å bruke
> for eksempel
> [1Password for å laste hemmeligheter inn i miljøet](https://developer.1password.com/docs/cli/secrets-environment-variables/),
> eller en tilsvarende løsning. Av sikkerhetsgrunner bør du ikke skrive PAT-en direkte inn i
> .bash_profile.

### 3. Dekoratøren bruker [pnpm](https://pnpm.io) som pakkebehandler og Node.js som runtime

Hvis du allerede har pnpm installert, kan du hoppe over dette steget.

Du kan installere pnpm globalt slik:

```bash
npm install --global pnpm
```

(Du kan også installere pnpm med Brew, curl osv.: https://pnpm.io/installation)

### 4. Gå til rotmappen og installer avhengigheter

```bash
cd nav-dekoratoren
pnpm install && pnpm run build
```

### 5. Start Dekoratøren lokalt

```bash
pnpm run dev
```

Du skal nå kunne åpne Dekoratøren på http://localhost:8089/.

---

## Bidrag

### Retningslinjer

Noen vennlige påminnelser før du begynner:

- Sjekk om det allerede finnes en lignende åpen PR.
- Knytt eventuelle eksisterende saker til PR-en for enklere sporing.
- Skriv tydelige commit-meldinger og PR-beskrivelser (unngå for eksempel «fix stuff again»). Merk at
  PR-er kun kan squashes ved merge til main.
- Ved endringer i Dekoratøren, sjekk og oppdater
  [Aksel-dokumentasjonen](https://aksel.nav.no/komponenter/dekoratoren/dekoratoren) og
  nav-dekoratoren-skillen i [navikt/copilot](https://github.com/navikt/copilot), slik at
  integrasjonsveiledningene stemmer med gjeldende oppførsel.
- Spør om hjelp dersom du er usikker eller trenger bistand med testing.
- Dev-ingressen brukes av mange applikasjoner i NAV og forventes å være stabil. Hvis du er usikker
  på endringene dine, finnes det en beta-ingress hvor det er mer aksept for at ting kan gå i
  stykker. Se GitHub Action-en `Deploy to Team Nav.no beta`.

### Konsumentlogging

Når du tester en integrasjon som kaller Dekoratøren direkte, bør du sette `teamName` slik at
logger kan knyttes til riktig team.

`teamName` skal følge formatet `teamnavn.namespace`, der hver del kun bruker små bokstaver, tall,
bindestrek og punktum. Eksempler: `team-navno.navno`, `minside.personbruker`.

Dette gjelder særlig ved:

- SSR uten `@navikt/nav-dekoratoren-moduler`
- CSR med `@navikt/nav-dekoratoren-moduler`

### Linting og testing

Husky kjører linting når du committer endringene dine. Du kan også kjøre
`lint-staged --config package.json` på filer som er staged.

Testing kjøres med `pnpm run test` og kjører testene for pakkene `/client` og `/server`.

### Deploy til dev

Hvis du ønsker å teste branchen din, kan du deploye den via workflow-triggeren i GitHub Actions
under fanen Actions:

- `Deploy to dev` – bruk denne hvis du er trygg på at branchen og endringene er stabile.
- `Deploy to Team nav.no beta` – bruk denne hvis du ønsker å teste endringer som potensielt kan
  skape
  problemer.

### Deploy til produksjon

Når PR-en din er godkjent, kan du merge den til main, og en produksjonsdeploy blir automatisk
trigget.

Alle miljøer deployes til `navno`. Produksjonsdeploy og ukentlig eller manuell oppfrisking av
base-imaget bruker samme workflow, `build-deploy-prod.yml`, med ett bygg og én deploykjede.
`deploy-instance.yml` deployer Unleash-token, forrige interne versjon, gjeldende app og HPA,
lagrer versjonstilstanden og oppdaterer til slutt versjonsautoriteten.

Felles manifester ligger i `.nais/config.yml`, `.nais/config-internal.yml`,
`.nais/network-policy.yml` og `.nais/version-authority-configmap.yml`. Miljøvariabler ligger i
`.nais/vars/<instance>.yml`. Nav.no-beta bruker fortsatt instans- og GitHub-miljønavnet `dev-beta`.
De miljøspesifikke GitHub-variablene `NAVNO_PREV_VERSION_ID` og `NAVNO_PREV_IMAGE` beholdes;
de gamle `PREV_*`-verdiene fra personbruker brukes ikke.

Interne versjoner har TTL på 168 timer i prod, 12 timer i dev-stable, 2 timer i betaene og
7 timer i dev3. `DEPLOY_PREVIOUS` er som før aktivert som standard i dev-stable og dev3, men
ikke i betaene. Prod aktiverer alltid forrige-versjon-steget; det hoppes over hvis lagret
versjon mangler eller er samme commit som den som deployes.

### Overgang til navno i produksjon

Produksjonskonfigurasjonen utelater foreløpig `ingresses`. De offentlige URL-ene skal ikke
endres: `https://www.nav.no/dekoratoren` og `https://appres.nav.no/common-html/v4/navno`.
Rutene støttes fortsatt av serveren, og `ingress-prefixes.test.ts` dekker dem eksplisitt frem
til ingressene legges tilbake i `.nais/vars/prod.yml`.

En separat forvaltet proxy i personbruker skal videresende både ingress- og service
discovery-trafikk til `nav-dekoratoren.navno`. Denne repoendringen verken deployer proxyen
eller sletter eksisterende ressurser i personbruker. Koordiner følgende før overgangen:

1. Kontroller at appen i navno er klar, med HPA, secret-ene `nav-dekoratoren` og
   `nav-dekoratoren-unleash-api-token`, ConfigMap `dekoratoren-version-authority-prod`,
   registry-/CDN-tilgang og riktige `NAVNO_PREV_*`-verdier i GitHub-miljøet `prod`. Sjekk at
   secret-ene finnes uten å skrive ut innholdet.
2. Sjekk hvilke versjons-ID-er konsumentene fortsatt ber om, og hvilke interne versjoner som
   finnes i navno. Historiske apper i personbruker flyttes ikke automatisk. Avklar om
   nødvendige eldre versjoner må opprettes i navno, eller om fallback til gjeldende versjon
   er akseptabelt. Behold gamle CDN-filer for sider som allerede er rendret.
3. Avtal proxyens utrulling, overvåking og rollback med den som forvalter den. Verifiser
   videresending av metode, body, query, headere og cookies, eventuell strømming og
   versjonsfestede kall. Proxyen trenger egne tilgjengelighets- og feilalarmer:
   appmetrikker i navno ser ikke forespørsler som stopper før de når appen.
4. Koordiner merge og deploy med proxyens beredskap. `.nais/alerts.yml` overvåker bare navno,
   og `deploy-alerts.yml` kjører uavhengig av app-deployen. Kontroller at den konsoliderte
   workflowen ikke lenger oppdaterer appen i personbruker.
5. Flytt ingressene manuelt med `kubectl` etter avtalt prosedyre. Noter hvem som eier rutene
   i hvert steg: kompatibilitetsproxyen og den endelige ingressen i navno er ulike deler av
   overgangen. Bekreft Nais sin håndtering av manuelle endringer før neste app-deploy;
   deklarative oppdateringer kan overskrive manuelt satt ingresskonfigurasjon.
6. Sjekk begge offentlige URL-er og direkte service discovery til navno: SSR/CSR, auth,
   assets, `/api/version` og kall til tidligere versjoner. Følg logger og metrikker i navno
   og proxyens egen overvåking.
7. Legg begge ingressene tilbake i `.nais/vars/prod.yml` i en egen endring når repoet skal
   forvalte dem igjen. Fjern samtidig listen over manuelt forvaltede prod-ingresser i
   `ingress-prefixes.test.ts`.

Ha et kjent fungerende image og en avtalt rollback for proxy og ingress klar. Ikke kjør en
gammel workflow-revisjon som rollback: den kan gjenoppta dobbel deploy og overskrive proxyen
i personbruker. Bruk den konsoliderte navno-kjeden hvis et eldre app-image må deployes.

### Unleash

Hvis `UNLEASH_SERVER_API_URL` eller `UNLEASH_SERVER_API_TOKEN` mangler, starter appen uten
Unleash-klienten og logger en advarsel. Da brukes standardverdiene: skjermdeling, chatbot-script
og Innblikk er aktivert. Nais-manifestene krever likevel secretet
`nav-dekoratoren-unleash-api-token`, som opprettes av `unleash-api-token.dev.yml` eller
`unleash-api-token.prod.yml` i navno. Den delte Unleash-instansen heter fortsatt `personbruker`.

### Versjonsproxy og metrikker

`version_proxy_requests_total` teller forespørsler med en annen versjon enn podens egen.
Metrikken har etikettene `result` (`proxied`, `error_response`, `not_found`, `unreachable`),
`origin` (`navno-frontend`, `other`, `unknown`), `route` (`auth`, `header`, `footer`, `ssr`,
`consentping`, `other`) og `build_time` (`true`, `false`). `unknown` betyr at `origin` mangler; alle andre origin-verdier enn `navno-frontend`
samles i `other`. Ruter utenfor de fem navngitte samles også i `other`. Versjons-ID og
vilkårlige URL-er brukes ikke som etiketter.
Strukturerte versjonsproxy-logger inkluderer `teamName` når konsumenten sender det, slik at feil
kan spores til en konkret applikasjon uten å øke metrikkens kardinalitet. Mangler `teamName`,
kan `refererHost` (vertsnavnet fra `Referer`-headeren, uten sti) vise hvilken side forespørselen
kom fra.

`build_time="true"` og loggfeltet `buildTime` betyr at siden ble rendret under `next build`.
Moduler-pakken merker slike SSR-forespørsler med `decoratorModulerBuildTime=true`, og klienten
sender flagget videre på senere kall som `/auth`. Slike sider sender versjons-ID-en fra da appen
ble bygget helt til appen deployes på nytt, se
[README-seksjonen om statisk generering](README.md#unnga-statisk-generering). SSR-kall fra
byggesteget logges også som en advarsel med `buildTime`.

Under bygg finnes ikke `teamName`, så moduler-pakken sender i stedet `decoratorModulerBuildApp`
med repoet fra `GITHUB_REPOSITORY` (for eksempel `navikt/min-app`), eller pakkenavnet fra
`npm_package_name` når bygget ikke kjører i GitHub Actions. Verdien logges som `buildApp` i
advarselen og i proxyloggene, og sendes videre på senere kall fra siden.

I [Grafana Explore](https://grafana.nav.cloud.nais.io/explore) gir denne spørringen oversikt
over forespørsler per resultat siste time. Filteret `origin=~".+"` utelater eldre metrikktidsserier
fra før `origin`-etiketten ble innført:

```promql
sum by (result) (
  increase(version_proxy_requests_total{namespace="navno",app="nav-dekoratoren",origin=~".+"}[1h])
)
```

For å følge forespørsler der versjonens interne app ikke lenger finnes, fordel `not_found` på
`origin` og `route`:

```promql
sum by (origin, route) (
  increase(version_proxy_requests_total{namespace="navno",app="nav-dekoratoren",result="not_found",origin=~".+"}[1h])
)
```

`teamName`, `buildApp` og `refererHost` finnes i strukturerte logger, ikke som metriketiketter;
ikke legg teamnavn, appnavn, vertsnavn eller versjons-ID-er til metriketiketter. I OpenSearch er
`x_metaData` lagret som én JSON-streng, så søk som `x_metaData.teamName:…` gir ingen treff. Søk i
stedet på meldingsteksten, og les verdiene i `x_metaData`-kolonnen:

- Versjoner uten intern app: `application:nav-dekoratoren AND cluster:prod-gcp AND message:"no internal app exists"`
- SSR-kall under `next build`: `application:nav-dekoratoren AND cluster:prod-gcp AND message:"SSR-forespørsel fra next build"`

Andelen `not_found` som kommer fra statisk genererte sider:

```promql
sum by (build_time) (
  increase(version_proxy_requests_total{namespace="navno",app="nav-dekoratoren",result="not_found",origin=~".+"}[1h])
)
```

Bare konsumenter på en moduler-versjon som sender flagget, telles som `build_time="true"`.

---

## Arkitektur og teknisk løsning

Denne delen forklarer hvordan Dekoratøren er bygget opp:

- Overordnet arkitektur
- Web Components og styling
- Server-side kontra client-side rendering
- Diverse tjenester for spørreundersøkelser og analyse

### Overordnet arkitektur

Dekoratøren er skrevet uten bruk av spesifikke rammeverk. Alt er basert på native web-API-er og
nettleserfunksjonalitet uten ekstra abstraheringer. Målet er å holde Dekoratøren så lettvekts som
mulig.

Kildekoden er delt inn i følgende pakker:

- **client** – klientsidekode og komponenter.
- **server** – alle elementer og all kode som kan kjøres på serveren som del av server-side
  rendering,
  inkludert `server.ts` som håndterer API-ruting.
- **icons** – alle ikoner, både egne ikoner for Dekoratøren og ikoner fra `@navikt/aksel-icons`.
- **shared** – funksjoner og typer som deles mellom pakkene.
- **next-pages-router-example** – en liten Next.js-applikasjon som lar deg forhåndsvise Dekoratøren
  på
  `localhost:8089` når du kjører `pnpm run dev`.

Disse pakkene fungerer som separate workspaces og bygges også separat gjennom kjeding av
byggekommandoer. Se `build`-scriptet i `package.json`.

Årsaken til denne pakkestrategien er at hver pakke har egne behov for hvordan den bygges. For
eksempel kjører `icons` et eget byggeskript (`build-icons.ts`) som kompilerer både egne ikoner og
`@navikt/aksel-icons` til `dist`-mappen.

### Web Components og styling

De fleste komponentene er bygget som Web Components. Dette bidrar til å kapsle inn struktur og
styling slik at stilregler og skript ikke lekker til andre deler av
Dekoratøren. [Du kan lese mer om Web Components her.](https://developer.mozilla.org/en-US/docs/Web/API/Web_components)

### Server-side vs client-side rendering

Dekoratøren forsøker å gjøre mest mulig rendering på serveren før innholdet sendes til
applikasjonen.

### Storybook

Du finner en oversikt og dokumentasjon for hver komponent
i [Storybook](https://navikt.github.io/nav-dekoratoren).

Du kan også kjøre Storybook lokalt, for eksempel hvis du jobber med en spesifikk komponent:

```bash
pnpm run storybook
```

Deretter kan du åpne Storybook i nettleseren på [http://localhost:6006](http://localhost:6006).

#### Opprette nye komponenter eller endre eksisterende

Stories for hver komponent har prefixen `.story.tsx`.

Husk å oppdatere eventuelle prop-endringer eller legge til nye stories dersom du oppretter en ny
komponent i Dekoratøren eller gjør endringer i en eksisterende komponent.
