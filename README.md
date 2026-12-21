# Krundikaart 3.0

Eesti äri- ja tootmismaa kaart ja analüüsivahend. Kõik andmed tulevad ametlikest avalikest allikatest ja uuenevad automaatselt iga päev.

## Mida leht teeb

- **Kinnistud**
  - Loend sisaldab kõiki kehtivaid katastriüksusi, millel vähemalt üks sihtotstarve on ärimaa või tootmismaa. 20.12.2026 seisuga oli neid 51 741.
  - Filtrid: sihtotstarve, pindala, maakond, omavalitsus, sihtotstarbe osakaal, omandivorm, kuju täituvus, liidetav ala ja kaardil nähtav ala.
  - Filtreid saab salvestada ja jagada lingina. Loendi saab alla laadida CSV-failina.
- **Otsing** käib nii arendusmaade andmestikust kui ka otse Maa- ja Ruumiameti teenusest. Nii leiab ka kõik ülejäänud 779 753 katastriüksust, sõltumata filtritest. Otsida saab aadressi, katastritunnuse, kinnistu numbri, asula ja valla järgi.
- **Kaart**
  - Aluskaardi ja ortofoto saab valida. Kõik katastripiirid on nähtavad suumil 14 ja lähemal.
  - Suumil 15 ja lähemal näidatakse arendusmaade polügoone.
  - Klõps mis tahes katastriüksusel küsib selle andmed otse ametlikust teenusest.
- **Detailvaade** jaguneb kolmeks:
  - kontrollitud andmed koos otsekontrolliga ametlikust teenusest;
  - arvutatud näitajad: kuju, naabrid, liidetav ala ja tegevuskohad 1 km raadiuses;
  - andmed, mis puuduvad.

  Lisaks on seal sobivus 13 arendustüübi kohta, kiire tasuvusarvutus ja lingid registritesse.
- **Liiklus ja hooned**: kaardil saab sisse lülitada liikluskihi (sõidukit ööpäevas). Iga kinnistu juures on tugevaim liiklusvoog 500 m piires ja hoonestus ETAK-i järgi. Filtrid: „Liiklus alates“ ja „Ainult hooneta kinnistud“.
- **Ankurrentnikud**: iga kinnistu juures soovitatakse kuni 5 ketti. Arvesse lähevad keti asukohtade tühimik, krundi sobivus keti tüüpilisele asukohale, keti suurus ja ümbruse aktiivsus.
- **Hindamine** arvestab ainult näitajaid, millel on andmed olemas. Puuduv andmestik ei anna plusse ega miinuseid. Iga hinde juures näidatakse usaldusväärsust. Kaalusid saab muuta.
- **Piirkonnad**: kokkuvõte maakondade ja omavalitsuste kaupa ning katastrimuutuste ajalugu igapäevastest uuendustest.
- **Ettevõtted**: OpenStreetMapi brändid ja nende asukohad. Laienemisanalüüs leiab arendusmaad, mille valitud raadiuses brändil asukohta pole.
- **Andmete seis**: iga allika viimane edukas uuendus, kontrollid ja teadaolevad piirangud.

## Andmeallikad

| Andmed | Allikas | Uuendus |
|---|---|---|
| Katastriüksused (äri- ja tootmismaa) | Maa- ja Ruumiamet, WFS `kataster:ky_kehtiv` | iga päev muutused, pühapäeviti täielik laadimine |
| Kõik katastriüksused (otsing ja klõps) | sama teenus | reaalajas, otse brauserist |
| Katastripiirid kaardil | Maa- ja Ruumiamet, WMS | reaalajas |
| Aluskaart, ortofoto | Maa- ja Ruumiamet, tiles.maaamet.ee | reaalajas |
| Tegevuskohad | © OpenStreetMapi kaastöölised (ODbL), Overpass API | iga päev |
| Liiklussagedus (aasta keskmine ööpäevas) | Transpordiameti teeregister, WFS `ms:n_liiklussagedus` | iga päev |
| Hooned | Maa- ja Ruumiamet, ETAK WFS `etak:e_401_hoone_ka` | pühapäeviti; muutunud piiriga kinnistul teadmata kuni järgmise laadimiseni |

## Automaatne uuendus ja kontrollid

`.github/workflows/update.yml` käivitub iga päev kell 01:17 UTC. Selle saab käivitada ka käsitsi: Actions → Run workflow.

1. Kõigepealt jooksevad testid (`pipeline/tests`, sh krüpteerimise test).
2. `crypt.mjs decrypt-prev` dekrüpteerib eelmise avaldatud seisu. `build.py` küsib teenusest ainult muutunud üksused. Pühapäeval, esimesel korral ja parooli muutumisel laaditakse kõik üksused uuesti.
3. Enne avaldamist kontrollitakse, et:
   - üksuste arv võrdub ametliku arvuga;
   - tunnused on unikaalsed ja õige kujuga;
   - geomeetria ja pindala on olemas;
   - arv ei langenud üle 3%.
4. Kui mõni kontroll ebaõnnestub, uut andmestikku ei avaldata. Lehel jääb viimane kontrollitud seis ja hoidlasse avatakse teade (issue).
5. Tegevuskohtade uuenduse ebaõnnestumisel jääb kasutusse eelmine seis ning see märgitakse lehel "vana seis".
6. `crypt.mjs encrypt` krüpteerib kõik andmefailid ja kontrollib, et krüpteerimata faile ei jäänud. Alles siis leht avaldatakse.

Andmetöötlus kasutab ainult Pythoni ja Node.js-i standardteeke.

## Privaatsus: leht avaneb ainult parooliga

- Kõik andmefailid krüpteeritakse enne avaldamist (`pipeline/crypt.mjs`): AES-256-GCM, võti tuletatakse paroolist PBKDF2-SHA256 abil (600 000 kordust). Lehele jõuavad ainult krüpteeritud failid ja `data/key.json` (sool ja kontrollväärtus, mitte võti).
- Parool on ainult GitHubi salasõnas `KK_PASSWORD`. Kui see puudub või on lühem kui 12 märki, uuendus peatub ja krüpteerimata andmeid ei avaldata.
- Leht küsib parooli enne, kui laadib ühtegi andmefaili. Võti tuletatakse brauseris ja seda ei saadeta kuhugi. Valikuga „Jäta meelde selles seadmes“ jääb võti brauserisse. „Andmete seisu“ aknas on nupp „Unusta parool selles seadmes“.
- Parooli vahetamiseks muuda salasõna ja käivita uuendus (Actions → Run workflow). Seejärel küsitakse parooli kõigis seadmetes uuesti.
- Avalikud on lehe kood ja sisselogimisvaade. Andmed ning sinu otsingud ja filtrid ei ole avalikud. Otsing kõigi katastriüksuste seast käib sinu brauserist otse Maa- ja Ruumiameti avalikku teenusesse. Otsingumootoritel on keelatud lehte indekseerida.
- Isiklik töölaud asub eraldi privaatses Claude'i artefaktis: projektid, rentnikud, pakkumised ja arendusmudelid. Selle aadressi saab määrata failis `site/config.js`. Tühi väärtus peidab lingi.

## Paigaldus GitHub Pagesisse

1. Loo GitHubis uus hoidla, näiteks `krundikaart`. Tasuta kontol peab hoidla olema **avalik**, et GitHub Pages töötaks. Andmed on sellest hoolimata krüpteeritud.
2. Lisa parool: Settings → Secrets and variables → Actions → New repository secret.
   - Name: `KK_PASSWORD`
   - Secret: sinu parool, vähemalt 12 märki.
3. Ava Settings → Pages → Build and deployment → Source ja vali **GitHub Actions**.
4. Lisa hoidlasse selle kausta sisu koos kaustaga `.github`.
   - Brauseris: Add file → Upload files.
   - Käsurealt: `git push`.
5. Esimene laadimine käivitub ise. Selleks kulub umbes 10–20 minutit, edenemist näeb vahekaardil Actions.
6. Leht ilmub aadressile `https://<kasutaja>.github.io/<hoidla nimi>/` (siin https://bollverkaavo-svg.github.io/Krundikaart1/) ja küsib parooli.

## Kohalik käivitamine

```bash
python pipeline/build.py --out build/site --full   # vajab ligipääsu gsavalik.envir.ee ja overpass-api.de
cp -r site/* build/site/
cd build/site && python -m http.server 8000
python -m unittest discover -s pipeline/tests -v
node pipeline/tests/crypt.test.mjs
```

Kohalikult krüpteerimata andmetega (ilma failita `data/key.json`) avaneb leht ilma paroolita.

## Teadaolevad piirangud

- Avaandmete väli `maks_hind` võib erineda kiirpäringus näidatud maksustamishinnast. Näiteks 66201:001:0582 puhul olid väärtused 58 813 € ja 33 443 € (kontrollitud 20.12.2026). Lehel on see märgitud.
- Ametlik WFS ei tõlgenda GET-päringus täpitähti. Otsing asendab need ühe tähe metamärgiga, ruumifilter kasutab koordinaate järjekorras põhja-, siis idakoordinaat. Mõlemad on päris teenusega kontrollitud.
- Andmed seni puuduvad: hoonestus, planeeringud, tehnovõrgud, liiklussagedus, rahvastik ja sõiduajad ning ettevõtete registriandmed. Need on järgmiste etappide töö ja seni hindesse ei lähe.

## Struktuur

```
site/                 avalik leht (index.html, app.js, scoring.js, finance.js, lest.js, config.js)
pipeline/build.py     andmete laadimine, kontroll ja lehe andmefailid
pipeline/geo.py       L-EST97 teisendus, pindala, kuju, naabrid
pipeline/crypt.mjs    andmete krüpteerimine ja eelmise seisu dekrüpteerimine
pipeline/tests/       testid (sh päris Väljavahi tee 4 andmed)
.github/workflows/    igapäevane uuendus ja avaldamine
status/               viimase eduka uuenduse märge
```
