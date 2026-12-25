# Gpath Lite (`GPProbe`)

Kevyt ja luotettava sovellus **Gpath Pin** (`GPATH_Sensor`) -anturille. Sisältää suoraan selaimessa (iPhone / Android / PC) toimivan **Web Bluetooth -sovelluksen** (`index.html`), analytiikkanäkymän (**Gpath Dashboard**, `dashboard.html`) sekä natiivin **SwiftUI iOS -lähdekoodin** (`ios/GpathLite/`).

## Käyttö iPhonella ilman Mac-tietokonetta (Web Bluetooth + Bluefy)

1. Lataa iPhonelle App Storesta ilmainen **Bluefy – Web BLE Browser** -selain.
2. Avaa Bluefy-selaimessa osoite:
   **`https://nalkamaa.github.io/GPProbe/`**
3. Varmista, että virallinen Gpath-sovellus on suljettu ja Gpath Pin on päällä.
4. Paina **Yhdistä** ja valitse listalta `GPATH_Sensor`.

## Ominaisuudet

- **Suora BLE-yhteys ja automaattinen kättely (`0x06` -> `0x86`)**: Pitää yhteyden vakaana ja näyttää akun varauksen (`%`).
- **Treenin esivalinnat**:
  - Päivämäärän valinta
  - Vapaasti muokattava liikelista (voit lisätä ja poistaa omia liikkeitä)
  - Kuorma (`kg`) ja tavoitetoistot (`Tavoite`)
- **Reaaliaikaiset mittarit**:
  - **Movement Power**: keskinopeus (`m/s`) ja teho (`W`), kalibroitu virallisen sovelluksen kaavalla
  - **Controlled Lowering**: laskuvaiheen nopeus (`m/s`) värikoodattuna (`0.20–0.60 m/s` vihreä, `> 0.60 m/s` punainen)
  - **Range of Motion (ROM)**: toistojen keskimääräinen liikelaajuus (`cm`) ja toistokohtainen ROM
- **Äänimerkit & puhepalaute (Web Audio / WAV / TTS)**:
  - Nollaus valmis (sarja voi alkaa), toisto rekisteröity, tavoitetoistomäärä saavutettu ja lepoajastimen ääni
  - Valinnainen varoitusääni liian nopeasta laskusta (`> 0.60 m/s`), nopeuden puhepalaute sekä *+1 toisto* -äänikehote
  - Äänitila-asetus iOS/Bluefy-käyttöön: **Musiikkiystävällinen** (oletus: taustamusiikki jatkuu, vaatii että iPhonen äänetön tila on pois päältä) tai **Aina kuuluva** (kuuluu myös äänettömässä tilassa, mutta keskeyttää musiikin). Valinta on laitekohtainen eikä synkronoidu
- **Kalenteri & CSV-vienti**:
  - Kuukausikalenteri, jossa treenipäivät on merkitty vihreällä pisteellä
  - Päiväkohtainen yhteenveto ja sarjojen tarkastelu
  - Tallennetun sarjan liikkeen vaihto (✎ Liike) ja sarjan poisto
  - Koko treenihistorian vienti `.csv`-tiedostoon (Excel / Google Sheets -yhteensopiva)

## Syvä VBT-analyysi (Analyysi-välilehti + live-sarja)

- **Velocity Loss (VL %) parhaasta toistosta** (`V_best`), ei 1. toistosta → PAP, telineestä otto ja maastavedon kuollut lähtö eivät vääristä tulosta. Telineestä otto / vajaa liikerata tunnistetaan "epäilyttäväksi" ja jätetään laskennan ulkopuolelle.
- **Harjoitustavoite → VL-katkaisuraja** (kyykky / penkki / maastaveto):
  - **Piikkaus** (85–95 % 1RM): 10 / 10 / 5 %
  - **Kehittävä maksimivoima** (78–86 % 1RM, oletus): 15 / 18 / 15 %
  - **Perusvoima / voima-hypertrofia v2.1** (70–80 % 1RM): porrastettu kuorma-alueittain kyykyssä/penkissä (**70–75 %**: 24/25 %, **76–80 %**: 20/20 %, **> 80 %**: 15/16 %), maastaveto 20 %
  - **Perusvoima, progressiomalli v3**: kyykky 30 %, maastaveto 35 % (kevennysviikolla 20 / 25 %)
  - Äänimerkki ja valinnainen automaattinen sarjan lopetus rajalla.
  - Maastavedossa Pin laskee joskus lattialla pidetyn tauon nostoon. Sovellus tunnistaa tämän vertaamalla laskun ja tauon kestoa sarjan muihin toistoihin: toisto lasketaan, mutta sen nopeus ei vaikuta arvioihin eikä lopeta sarjaa (merkintä *tauko mukana*, CSV:ssä `pause`).
- **MVT (failure-raja) ja RIR-arvio**: oletus 0,25 / 0,20 / 0,155 m/s (lattia 0,15 / 0,14 / 0,08 m/s), opitaan automaattisesti hitaimmasta suoritetusta toistosta tai asetetaan käsin. RIR = (V − MVT) / nopeuskustannus per toisto (sarjan oma kulmakerroin tai oletus 0,055 / 0,060 / 0,038 m/s).
- **Kyykyn re-rack -suodatus**: sarjan viimeisen toiston alhainen laskunopeus (`< 0,20 m/s`) tulkitaan telineeseen laskuksi eikä sakota laskunopeus-/RQI-arviossa.
- **Laatupisteet 0–100 (RQI)**: intensiteetti tavoitteeseen (40), väsymys (40) ja tankoreitti (20). Ilman raakadataa reitin tilalla ovat ROM-tasaisuus ja hallittu lasku. Lämmittelysarjat (< 65 % 1RM) tunnistetaan.
- **Kuorma–nopeusprofiili ja VBT-e1RM** (lineaarinen regressio, R²), tavoitenopeudet ja -kuormat, e1RM-trendi, päivän valmius samalla kuormalla aiempiin sessioihin verrattuna.
- **Touch-and-go -tunnistus** maastavedossa (tauko < 0,8 s), **MV/MPV**-valinta.
- **Vakaus & suorituskyky**: O(1)-välimuisti VBT-laskennalle ja `localStorage`-tallennustilan vikasietoisuus.
- CSV-vientiin lisätty toisto- ja sarjakohtaiset VBT-sarakkeet (vanhat sarakkeet ennallaan), viimeisinä `peak_velocity_m_s` ja `rep_interval_ms`.

### Gpath Pin -raakadata (80 Hz, `0xA4`)

Pin lähettää jokaisen sarjan jälkeen automaattisesti (~5–10 s viimeisen toiston jälkeen) 80 Hz aikasarjan. Sovellus kokoaa sen, kohdistaa toistoihin ja laskee:

- **Butterworth 4. aste, 8 Hz, nollavaiheinen** nopeuskäyrälle (tangon whip ja värinä pois).
- **Kuolokohta**: V₁ → V_min → V₂ -kuvio, korkeus pohjasta (cm), miniminopeus ja kesto. V_min < 0,10 m/s ⇒ RIR 0.
- **Tankoreitti (kokeellinen)**: gyro + kiihtyvyys -fuusio (Mahony), vaakakiihtyvyyden kaksoisintegrointi nousun yli nollanopeuskorjauksella. ΔX-rajat: kyykky 6 cm, maastaveto 3,5 cm; kaikissa liikkeissä vertailu sarjan parhaan toiston reittiin (> 3 cm ⇒ tekninen uupumus).
- **Kallistus**: tangon akselin kulman muutos nousun aikana, > 4° ⇒ epäsymmetriavaroitus.
- **RQI** = 0,40·intensiteetti + 0,40·väsymys + 0,20·tankoreitti (sarjatasolla väsymysosan määrää väsynein toisto).

Anturimalli (validoitu btsnoop-kaappauksista, fuusio toistaa firmwaren pystykiihtyvyyden r = 0,99): kiihtyvyys = sarakkeet 0, 1, 5 (2048 LSB/g), gyro = sarakkeet 2–4 (16,4 LSB/°/s). Tangon akseli tunnistetaan automaattisesti lepoasentojen painovoimasta tai asetetaan käsin (Analyysi → VBT-asetukset). Viimeisimmät 5 raakadatasarjaa voi viedä CSV:nä.

## Käänteismallinnettu BLE-protokolla

Täydellinen protokollakuvaus löytyy tiedostosta [`tools/PROTOCOL.md`](tools/PROTOCOL.md).

## Päivän suositus ja progressiomallit

| Tavoite | Kyykky ja maastaveto | Penkki |
|---|---|---|
| **Perusvoima** (jakson Kerääminen) | v2.1 tai v3 (asetus) | v2.1 |
| **Maksimivoima** (Muuntaminen, Kevennys / testi) | v2.1 + Prilepin | v2.1 + Prilepin |
| **Piikkaus** (Realisointi) | v2.1 + Prilepin | v2.1 + Prilepin |

**Prilepinin taulukkoa ei käytetä perusvoimassa**, ei v2.1:ssä eikä v3:ssa. Se on jäljellä vain vanhassa maksimivoima- ja piikkauslogiikassa.

### Perusta: malli v2.1

Kun päivän aikana on tehty **viitesarja (ankkurisarja)** ~65–82 % 1RM ennen työsarjoja maksimaalisella tahdolla, sovellus laskee:

1. **Päivän e1RM**: ankkurisarjan V_best ja oma kuorma–nopeuskulma aiemmista treeneistä (tai kalibroitu taulukko), + päivän profiili jos ≥ 2–3 kuormaa.
2. **Valmius (`% e1RM` -skaalassa, v2.1)**: ensisijaisesti suora 90 pv saman kuorman `Δv` muunnettuna L–V-kulmakertoimella `% e1RM` -yksikköön; varalla oma L–V-profiili + puhdistettu 42 pv e1RM-baseline. Valmiusarviossa priorisoidaan ankkurisarja ja ≥ 70 % 1RM sarjat (pitkät kevyet lämmittelyt eivät vääristä arviota).
3. **Harjoitusmalli tavoitteen mukaan**:
   - **Maksimivoima / piikkaus (vanha logiikka)**: toistot ja volyymi Prilepinin taulukosta, rajattuna VL-rajalla ja RIR-varmuudella.
   - **Perusvoima v2.1**: volyymia ohjataan työsarjoilla ja kuorma-alueen toistoikkunoilla (RIR 2–4, maastavedossa 2–3):

     | % e1RM | Toistot (kyykky/penkki) | Kyykky VL (pun.) | Penkki VL (pun.) | Maastaveto |
     |---|---|---|---|---|
     | 70–75 % | 6–8 | 24 % (28 %) | 25 % (30 %) | 3–6 toistoa, VL 20 % (25 %) |
     | 76–80 % | 4–6 | 20 % (25 %) | 20 % (26 %) | 3–6 toistoa, VL 20 % (25 %) |
     | > 80 % | 3–5 | 15 % (20 %) | 16 % (22 %) | 3–5 toistoa, VL 20 % (25 %) |

     Kevennyksessä VL-raja on 12–15 %.
4. **Hyvän / huonon päivän autoregulaatio**:
   - **Hyvä päivä (`≥ +3 % e1RM`)**: kyykyssä/penkissä perusvoimassa ensisijaisesti +1 toisto/sarja (klikattavina vaihtoehtoina kuormakorotus tai +1 työsarja); jos toistoikkuna on täynnä, +1 työsarja (katto 5). Maastavedossa askellataus 3 → 4 → 5 sarjaa ja +5 kg korotus valmiuden ollessa ≥ +3,5 % (tai kevyiden edellisten sarjojen oikopolulla).
   - **Huono päivä (`≤ −4 % e1RM`)**: kyykyssä/penkissä **MEV-ylläpitotreeni** (−7 % kuorma, 3–4 sarjaa, lopetus kun tavoite täynnä tai RIR ≤ 2 / VL ≥ 20 %); maastavedossa kevennetty kuorma ja 2–3 työsarjaa.
   - **Perusvoiman suojaukset**: sarjaa ei lyhennetä alle 3 toiston (sen sijaan suositus −5 % kuorma), ja 1. työsarjan ylitykselle sekä vajaille sarjoille on omat suojauksensa.
5. **Kalenterivapaa väsymysvahti**: tunnistaa peräkkäiset huonot treenit tai laskevan ankkuritrendin (> 3,5 % lasku) ja ehdottaa yhden kevennystreenin (VL-katto 15 %, ei kuormarangaistusta seuraavaan treeniin). Ehdotuksen voi hyväksyä (−10 % kuorma tai vähemmän sarjoja) tai ohittaa.
6. **Sarjojen välinen säätö**: jos työsarjan V_best / VL / RIR ylittää tai alittaa tavoitteen, sovellus ehdottaa kuorman tai sarjamäärän säätöä loppupäiväksi.

Työsarjat eivät muuta päivän e1RM:ää, joten suositus pysyy vakaana harjoituksen ajan. "Käytä"-painike täyttää kuorman ja toistot.

### Tallennetun sarjan liikkeen vaihto

Kalenteri → päivä → **✎ Liike** (tai Analyysi → Sarjat). Vaihdon voi tehdä yhdelle sarjalle tai kaikille päivän saman liikkeen sarjoille, ja sen voi heti kumota. Paino, toistot ja nopeudet eivät muutu, ja korjaus synkronoituu pilveen. Vanhan CSV:n tuonti ei palauta korjattua sarjaa väärälle liikkeelle.

### Progressiomalli v3 (kokeellinen, oletuksena pois)

Valitaan kohdasta **Analyysi → ⚙ → Progressiomalli**. Ohjaa kyykkyä ja maastavetoa, kun tavoite on perusvoima. Yksittäiset kevennystreenit (väsymysvahti) tulevat v2.1:stä.

**Treenin rakenne:** viitesarja (2–3 toistoa, ~75 %) → raskas osuus, 1 × 1 (87,5 %, hyvänä päivänä 90 %; mukana, kun takana on vähintään 2 treeniä 35 päivän aikana) → työsarjat (kyykky 4 × 5–6, maastaveto 3 × 4–5) → kevennyssarja 65 % (kyykky 1 × 8, maastaveto 1 × 6). Kortti näyttää vaiheet numeroituna listana. Painike ehdottaa aina listassa korostettua vaihetta samalla kuormalla.

**Miten tehty sarja lasketaan:** alle toistoikkunan jäävä sarja (tavoite kyykyssä alle 5, maastavedossa alle 4) ei ole työsarja. Jos se on selvästi työpainoa raskaampi (esim. 150 × 3, kun työpaino on 125), se on päivän raskas osuus, vaikka tavoitetoistot olisivat jääneet työsarjan arvoon. Muut lyhyet sarjat näkyvät kohdassa *Muut sarjat*. Seuraavan treenin vertailuun raskas osuus otetaan vain, jos työsarjoja ei tehty. Seuraava työsarja ei ole koskaan suunniteltua raskaampi.

| Edellinen treeni (raskain työsarja) | Seuraavaksi |
|---|---|
| Varastossa 0–1 toistoa | Toista sama |
| Varastossa 2–3 toistoa | Lisää toistoja: kyykky +2, maastaveto +1 koko treeniin |
| Varastossa 4 toistoa tai enemmän | Lisää kuormaa: kyykky +2,5 kg (5+ toistoa: +5 kg), maastaveto +5 kg |
| Toistoikkuna täynnä | Lisää kuormaa, toistot ikkunan alarajalle |

| Tilanne | Toiminta |
|---|---|
| Hyvä päivä (≥ +3 % omasta trendistä) | Kyykky +5 kg, maastaveto +7,5 kg |
| Huono päivä (≤ −4 %) | −7 % ja yksi sarja pois, ei ykköstä. Ei vaikuta seuraavaan treeniin |
| Työsarja jätti 0–1 toistoa | Loput sarjat −5 % |
| Tauko ≥ 14 pv | Sama kuorma, yksi sarja vähemmän |
| Kevennysviikko (jakso) | −10 % ja yksi sarja pois, ei ykköstä eikä kevennyssarjaa. Seuraava treeni jatkaa edeltäneestä kuormasta |

- **Kuorma-alue:** työsarjat pidetään välillä 75 % voimatrendistä – 82,5 % päivän e1RM:stä.
- **Päivän e1RM:** lasketaan suoraan nopeudesta ja kalibroidaan omiin työsarjoihin ja todistettuun maksimiin, joten arvio ei jää jälkeen kehityksestä.
- **Vakaus:** suunnitelma perustuu aiempiin päiviin ja viitesarjaan, joten se ei muutu kesken treenin. Menneen päivän luokitus (hyvä, normaali, huono) lasketaan vain sitä edeltäneistä treeneistä, joten myöhemmät treenit eivät muuta sitä.
- **Vertailutreeni:** kevennyssarja ei kuulu vertailuun.
- **Säännöt koodissa:** `index.html`:n `<v3-rules>`-lohko, josta myös simulaattori lukee ne. Raja-arvot ovat kokeellisia.

### Oma sarjamaksimi (kalibrointiankkuri)

Asetuksen kentät (**Analyysi → ⚙**) muuttuvat vain käsin. Laskennassa käytettävä ankkuri nousee silti automaattisesti: jos historiassa on 1–8 toiston sarja, josta laskettu 1RM ylittää asetuksen, sovellus käyttää sitä. Taulukon *Ankkuri-1RM* näyttää asetuksesta lasketun arvon, ei automaattisesti noussutta. Ankkuri ei laske itsestään.

### Jaksosuunnittelija (Analyysi-välilehti)

Blokkiperiodisaatio: **Kerääminen** (perusvoima 70–80 %) → **Muuntaminen** (maksimivoima 80–90 %) → **Realisointi** (piikkaus 85–95 %) → **Kevennys / testi**. Oletuspituudet 4 + 4 + 2 + 1 viikkoa. Kerääminen voi kestää enintään 12 viikkoa, muut vaiheet 8. Vaiheen voi ohittaa asettamalla sen pituudeksi 0.

- Jakso valitsee tavoitteen automaattisesti (tavoitevalikko lukittuu) ja tallentaa jokaiseen sarjaan jakson, viikon ja aallon.
- **Kerääminen (perusvoima):** v3 tai v2.1. Viikkoaalto ei muuta v3:n kuormia; vain kevennysviikko vaikuttaa. Vähintään 4 viikon vaiheen viimeinen viikko on kevennys.
- **Muuntaminen ja Realisointi:** viikkoaalto alaraja → optimi → yläraja → kevennys säätää volyymia vanhan maksimivoima- ja piikkauslogiikan mukaan.
- Esimerkki perusvoimakaudesta v3:lla: 12 + 0 + 2 + 1 viikkoa.
- Viikkovolyymi liikkeittäin (työsarjat, lämmittely pois) vs. edellinen viikko.
- Ehdotukset datasta: e1RM tasaantunut ≥ 2 vk → seuraava jakso; valmius ≤ −4 % kahdesti → kevennys etuajassa; viikkovolyymin hyppy > 30 %.
- Painikkeet: *Seuraava jakso nyt*, *Kevennys tälle viikolle* (siirtää loppua viikolla), *Lopeta jakso*.

### Vapaa treeni

Treeni-välilehden yläosan valinnalla. Pin kirjaa toistot normaalisti, mutta tavoitetoistoja, automaattista lopetusta, VL-hälytyksiä ja päivän suositusta ei käytetä. Sarja tallennetaan merkinnällä *vapaa*, ja se on analysoitavissa jälkikäteen kuten muutkin.

### Pilvisynkronointi (Firebase Firestore) & CSV/JSON-varmuuskopiot

Sovellus tukee pysyvästi ilmaista, lepotilatonta pilvisynkronointia **iPhone Bluefy ↔ PC** -laitteiden välillä (**Firebase Auth + Cloud Firestore Spark Free**, suoraan selaimen REST API:lla ilman ulkoisia skriptiriippuvuuksia):

- **Local-first & offline-salituki:** Sarjat tallentuvat aina ensin välittömästi `localStorage`:en (BLE-mittaus ei koskaan odota verkkoa) ja synkronoituvat automaattisesti taustalla pilveen (avattaessa, näkymään palatessa ja ~1,5 s sarjan/muokkauksen jälkeen). Verkon pätkiessä muutokset jäävät paikalliseen jonoon ja lähtevät automaattisesti yhteyden palatessa.
- **Pysyvä istunto ilman manuaalista virkistystä:** Sähköposti + salasana -kirjautuminen toimii suoraan iPhonen Bluefy-selaimessa (`WKWebView`), ja `refreshToken` uusii istunnon hiljaisesti taustalla.
- **Konfliktinhallinta:** Yksi Firestore-dokumentti per treenipäivä (`users/{uid}/workouts/{YYYY-MM-DD}`) + asetukset (`users/{uid}/meta/settings`). Sarjat yhdistetään pysyvällä `set.id`-tunnisteella ja poistolokilla (`deletedSets`).
- **CSV-tuonti & JSON-varmuuskopiointi:** Polussa **Analyysi → ⚙ Asetukset → Pilvisynkronointi & varmuuskopiot** voi tuoda aiempia GPProbe `.csv`-tiedostoja (duplikaatit suodatetaan automaattisesti, myös silloin kun sarjan liike on korjattu) sekä viedä/palauttaa täyden `.json`-varmuuskopion.

**Käyttöönotto (kertaluonteinen, ~5 min):**
1. Luo ilmainen **Spark (Free)** -projekti osoitteessa `console.firebase.google.com`.
2. Ota käyttöön **Authentication → Email/Password**, lisää oma käyttäjätunnuksesi (*Users*), kopioi oma **User UID**, ja kytke *Settings → User actions → Enable create (sign up)* **pois päältä**.
3. Luo **Firestore Database** sijaintiin **`eur3` (Europe)** (Production mode) ja aseta Security Rules lukituksi omaan UID:hen:
   ```javascript
   rules_version = '2';
   service cloud.firestore {
     match /databases/{database}/documents {
       match /users/{userId}/{document=**} {
         allow read, write: if request.auth != null
           && request.auth.uid == userId
           && request.auth.uid == '<OMA_USER_UID>';
       }
     }
   }
   ```
4. Rekisteröi Web App (`</>`), kopioi `apiKey` ja `projectId` joko `index.html`:n `FIREBASE_CONFIG`-vakioon tai suoraan sovelluksen **Analyysi → ⚙ Asetukset → Firebase-projektin asetukset** -kohtaan.

### Gpath Dashboard (`dashboard.html`)

Erillinen analytiikkanäkymä, johon pääsee suoraan `index.html`:n valikosta (tai osoitteesta **`https://nalkamaa.github.io/GPProbe/dashboard.html`**). Toimii samalla Firebase-kirjautumisella ja paikallisella datalla.

- **Viikkotason volyymi & voima**: tonnaasi, toistot, laskennallinen 1RM ja käytetyt kuormat.
- **Treenisykli**: päivien määrä treenien välissä liikkeittäin.
- **Kuorma–nopeusprofiili (L–V)** ja porautuminen treenipäiviin sekä yksittäisten sarjojen VBT-erittelyyn (käyttää samaa `baseStrength` v2.1 -vyöhyke- ja VL-logiikkaa sekä `meanVelocity`/`propulsiveVelocity` -nopeuslukuja).
- **Interaktiivinen termiopas**: *Termit & statistiikkaopas* sekä inline-selitykset kaikille keskeisille mittareille ja tunnusluvuille.

### Testit (ei ulkoisia riippuvuuksia)

```bash
node tools/test_vbt.mjs        # VBT-, v2.1- ja v3-regressiotestit (index.html)
node tools/progression-sim/n.mjs 1            # v3-sääntöjen 12 viikon simulaatio (siemen 1)
node tools/progression-sim/app-v3.mjs 1       # sama sovelluksen oman v3-suunnitelman läpi
node tools/test_dashboard.mjs  # Gpath Dashboard -yksikkötestit (dashboard.html)
```

Testi 38 (CSV-tuonti) vaatii omat tiedostot kansiossa `local-data/`, jota ei ole repossa. Ilman niitä se epäonnistuu. Simulaattori lukee omat CSV:t kansiosta `GPATH_CSV_DIR`, jos se on asetettu.

### Poistetut näkymät (korvattu uusilla)

Epley-1RM asetuksissa, liikkeen voiman osa-alue -laatikko ja -merkinnät, live-palkkikaavion väriselite, "1. → viimeinen" -pudotusbanneri sekä tallennetun sarjan palkkikaavio ja osa-alueanalyysi. Tilalla: päivän VBT-e1RM ja %1RM, toistokäyrä VL-raja- ja MVT-viivoineen, RQI ja raakadata-analyysi.