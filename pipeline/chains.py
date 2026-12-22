"""Kettide (brändide) tuvastus ja ühtlustamine.

OpenStreetMapis on paljudel kauplustel brändisilt puudu (nt „Grossi Toidukaubad“, „LIDL Rakvere“) või on sama kett
mitme kirjapildiga („Maxima X“, „Maxima XX“, „Coop Konsum“). Siin tuvastatakse kett nime, brändi ja operaatori järgi,
kontrollitakse koha liiki (nt „Rimi Apteek“ ei ole Rimi toidupood) ja ühendatakse sama koha topeltkirjed.
Overture Mapsi avaandmetest lisatakse ainult teadaolevate kettide asukohad, mida OpenStreetMapis veel pole.
"""
import math
import re
from collections import defaultdict

# OpenStreetMapi liigirühmad (shop/amenity/leisure väärtused)
K = {
    "groc": {"supermarket", "convenience", "grocery", "department_store", "general", "variety_store", "wholesale", "food", "frozen_food"},
    "fuel": {"fuel", "convenience", "car_wash", "gas"},
    "fuelonly": {"fuel"},
    "pharm": {"pharmacy", "chemist", "medical_supply"},
    "optic": {"optician"},
    "fast": {"fast_food", "restaurant", "cafe", "food_court", "ice_cream", "pastry", "bakery"},
    "diy": {"doityourself", "hardware", "trade", "building_materials", "garden_centre", "paint", "furniture", "interior_decoration",
            "houseware", "bed", "kitchen", "bathroom_furnishing", "flooring", "tiles", "windows", "doors", "appliance", "lighting",
            "carpet", "curtain", "electrical", "department_store", "tool_hire", "rental", "yes"},
    "cloth": {"clothes", "variety_store", "department_store", "shoes", "baby_goods", "gift", "houseware", "fashion_accessories",
              "bag", "jewelry", "discount", "yes"},
    "elec": {"electronics", "appliance", "computer", "mobile_phone", "hifi", "telecommunication", "yes"},
    "sport": {"sports", "outdoor", "bicycle", "clothes", "shoes", "yes"},
    "gym": {"fitness_centre", "sports_centre"},
    "padel": {"padel", "sports_centre", "fitness_centre", "pitch", "sports_hall", "club"},
    "bank": {"bank"},
    "alco": {"alcohol", "beverages", "wine", "convenience"},
    "book": {"books", "stationery", "cinema"},
    "beauty": {"cosmetics", "perfumery", "beauty", "chemist"},
    "pet": {"pet", "pet_grooming"},
    "auto": {"car_parts", "tyres", "car_repair", "car_wash", "car"},
}
# Overture Mapsi basic_category rühmad
OV = {
    "groc": {"food_and_beverage_store", "convenience_store", "supermarket", "grocery_store", "superstore", "warehouse_club_store",
             "discount_store", "shopping"},
    "fuel": {"gas_station", "fueling_station"},
    "fuelonly": {"gas_station", "fueling_station"},
    "pharm": {"pharmacy_and_drug_store", "pharmacy", "drugstore"},
    "optic": {"eyewear_and_optician", "optometrist", "eye_care_clinic", "eyewear_store"},
    "fast": {"fast_food_restaurant", "restaurant", "burger_restaurant", "pizza_restaurant", "cafe", "coffee_shop", "food_and_drink"},
    "diy": {"hardware_home_and_garden_store", "home_improvement_store", "hardware_store", "furniture_store", "home_goods_store",
            "department_store", "building_supply_store"},
    "cloth": {"fashion_and_apparel_store", "clothing_store", "discount_store", "department_store"},
    "elec": {"electronics_store", "appliance_store", "mobile_phone_store", "telecommunications_service"},
    "sport": {"sporting_goods_store", "sports_store"},
    "gym": {"gym", "fitness_center", "fitness_centre", "fitness_studio", "sport_or_fitness_facility"},
    "padel": {"padel_court", "tennis_court", "sport_court", "sport_league", "sport_or_fitness_facility", "sport_or_recreation_club",
              "sports_and_recreation", "sports_club_and_league", "sports_and_recreation_venue", "recreation_center",
              "stadium_arena", "gym", "fitness_center", "golf_course"},
    "bank": {"bank_or_credit_union", "bank"},
    "alco": {"liquor_store", "beer_wine_and_spirits_store", "food_and_beverage_store"},
    "book": {"bookstore", "books_music_and_video_store", "movie_theater", "cinema"},
    "beauty": {"cosmetics_and_beauty_supply_store", "beauty_store", "perfume_store"},
    "pet": {"pet_store", "pet_supply_store", "pet_service"},
    "auto": {"auto_parts_store", "tire_shop", "automotive_repair", "automotive_service", "car_wash"},
}
# kategooriad nagu build.CATS: 0 toit, 1 ehitus/kodu, 2 tanklad/auto, 3 söögikohad, 4 tervis, 5 sport, 6 teenused, 7 muud poed
CHAINS = [
    # (nimi, rühm, kategooria, muster) – järjekord loeb: täpsem enne üldisemat
    ("Coop Pank", "bank", 6, r"coop\s*pank"), ("Swedbank", "bank", 6, r"swedbank"), ("SEB", "bank", 6, r"\bseb\b"),
    ("LHV", "bank", 6, r"\blhv\b"), ("Luminor", "bank", 6, r"luminor"), ("Citadele", "bank", 6, r"citadele"),
    ("Lidl", "groc", 0, r"\blidl\b"), ("Maxima", "groc", 0, r"\bmaxima\b"), ("Rimi", "groc", 0, r"\brimi\b"),
    ("Selver", "groc", 0, r"\bselver\b"), ("Prisma", "groc", 0, r"\bprisma\b"), ("Coop Ehituskeskus", "diy", 1, r"coop\s*ehitus|ehituskeskus|tööriistamarket"),
    ("Coop", "groc", 0, r"\bcoop\b|\bkonsum\b|maksimarket"),
    ("Grossi", "groc", 0, r"\bgrossi\b"), ("Meie toidukaubad", "groc", 0, r"meie\s*toidukaubad"), ("A1000 Market", "groc", 0, r"\ba1000\b"),
    ("Aldar Market", "groc", 0, r"\baldar\b"), ("CityAlko", "alco", 0, r"city\s*alko"), ("SuperAlko", "alco", 0, r"super\s*alko"),
    ("Circle K", "fuel", 2, r"circle\s*k\b"), ("Neste", "fuel", 2, r"\bneste\b"), ("Alexela", "fuel", 2, r"alexela"),
    ("Olerex", "fuel", 2, r"olerex"), ("Terminal", "fuelonly", 2, r"\bterminal\b"), ("Jetoil", "fuel", 2, r"jet\s*oil"),
    ("Krooning", "fuel", 2, r"krooning"), ("Premium 7", "fuel", 2, r"premium\s*-?7"), ("Hepa", "fuel", 2, r"\bhepa\b"),
    ("Elenger", "fuelonly", 2, r"elenger"), ("Jazz Pesulad", "auto", 2, r"jazz\s*(selve)?pesu"), ("Vianor", "auto", 2, r"vianor"),
    ("Fixus", "auto", 2, r"\bfixus\b"), ("Autoekspert", "auto", 2, r"autoekspert"),
    ("Hesburger", "fast", 3, r"hesburger"), ("McDonald's", "fast", 3, r"mc\s*donald"), ("KFC", "fast", 3, r"\bkfc\b"),
    ("Burger King", "fast", 3, r"burger\s*king"), ("Subway", "fast", 3, r"\bsubway\b"), ("Pizzakiosk", "fast", 3, r"pi(zz|ts)akiosk"),
    ("Peetri Pizza", "fast", 3, r"peetri\s*pizza"), ("Pizza Hut", "fast", 3, r"pizza\s*hut"), ("Vapiano", "fast", 3, r"vapiano"),
    ("Chopsticks", "fast", 3, r"chopsticks"), ("MySushi", "fast", 3, r"my\s*sushi"), ("Caffeine", "fast", 3, r"\bcaffeine\b"),
    ("Apotheka", "pharm", 4, r"apotheka"), ("Benu", "pharm", 4, r"\bbenu\b"), ("Südameapteek", "pharm", 4, r"s[üu]dameapteek"),
    ("Euroapteek", "pharm", 4, r"euroapteek"), ("Instrumentarium", "optic", 4, r"instrumentarium"), ("Pere Optika", "optic", 4, r"pere\s*optika"),
    ("Eesti Optika", "optic", 4, r"eesti\s*optika"), ("Specsavers", "optic", 4, r"specsavers"), ("Norman Optika", "optic", 4, r"norman"),
    ("Bauhof", "diy", 1, r"bauhof"), ("Puumarket", "diy", 1, r"puumarket"), ("Harno", "diy", 1, r"\bharno\b"), ("K-Rauta", "diy", 1, r"k-?\s?rauta"), ("Ehituse ABC", "diy", 1, r"ehituse\s*abc"),
    ("Espak", "diy", 1, r"\bespak\b"), ("Decora", "diy", 1, r"\bdecora\b"), ("Stokker", "diy", 1, r"stokker"),
    ("Würth", "diy", 1, r"w(ü|u|ue)rth"), ("Ramirent", "diy", 1, r"ramirent"), ("Cramo", "diy", 1, r"\bcramo\b"),
    ("IKEA", "diy", 1, r"\bikea\b"), ("Bauhaus", "diy", 1, r"bauhaus"), ("JYSK", "diy", 1, r"\bjysk\b"),
    ("Hansaplant", "diy", 1, r"hansaplant"), ("Sotka", "diy", 1, r"\bsotka\b"), ("Isku", "diy", 1, r"\bisku\b"), ("ASKO", "diy", 1, r"\basko\b"),
    ("Euronics", "elec", 7, r"euronics"), ("Klick", "elec", 7, r"\bklick\b"), ("Arvutitark", "elec", 7, r"arvutitark"),
    ("Telia", "elec", 7, r"\btelia\b"), ("Elisa", "elec", 7, r"\belisa\b"), ("Tele2", "elec", 7, r"tele\s*2"), ("Photopoint", "elec", 7, r"photopoint"),
    ("Pepco", "cloth", 7, r"\bpepco\b"), ("Sinsay", "cloth", 7, r"sinsay"), ("Takko", "cloth", 7, r"\btakko\b"),
    ("H&M", "cloth", 7, r"\bh\s*&\s*m\b"), ("Lindex", "cloth", 7, r"lindex"), ("Reserved", "cloth", 7, r"\breserved\b"),
    ("New Yorker", "cloth", 7, r"new\s*yorker"), ("Rademar", "cloth", 7, r"rademar"), ("Koduekstra", "cloth", 7, r"koduekstra"),
    ("Douglas", "beauty", 7, r"\bdouglas\b"), ("Apollo", "book", 7, r"\bapollo\b"), ("Rahva Raamat", "book", 7, r"rahva\s*raamat"),
    ("PetCity", "pet", 7, r"pet\s*city"),
    ("Sportland", "sport", 5, r"sportland"), ("Decathlon", "sport", 5, r"decathlon"), ("Hawaii Express", "sport", 5, r"hawaii\s*express"),
    ("MyFitness", "gym", 5, r"my\s*fitness"), ("Lemon Gym", "gym", 5, r"lemon\s*gym"), ("24-7 Fitness", "gym", 5, r"24\s*[-/]?\s*7\s*fitness"),
    ("Gym!", "gym", 5, r"\bgym\s*!|\bgym\s+eesti\b"), ("Reval Sport", "gym", 5, r"reval\s*sport"),
    ("Padelikeskused", "padel", 5, r"padel"),
]
_RX = [(n, g, c, re.compile(p, re.I)) for n, g, c, p in CHAINS]
CHAIN_NAMES = [c[0] for c in CHAINS]
CHAIN_INFO = {n: (g, c) for n, g, c, _ in CHAINS}
# keti rühma tavaline liik (ametliku nimekirja kohtadel)
MAIN_KIND = {"groc": "supermarket", "fuel": "fuel", "fuelonly": "fuel", "pharm": "pharmacy", "optic": "optician", "fast": "fast_food",
             "diy": "doityourself", "cloth": "clothes", "elec": "electronics", "sport": "sports", "gym": "fitness_centre",
             "padel": "padel", "bank": "bank", "alco": "alcohol", "book": "books", "beauty": "cosmetics", "pet": "pet",
             "auto": "car_repair"}
# ketid, mille poed on üle võetud: nende vanad punktid uue keti ametliku koha lähedal eemaldatakse
REPLACED_BY = {"Prisma": "Coop"}
# Overture: kontorid, laod, pakiautomaadid jms ei ole müügikohad
OV_SKIP = re.compile(r"pakiautomaa|parcel|smartpost|logisti|keskladu|\bladu\b|kontor|office|peakontor|hostel|arena|staadion|stadium|"
                     r"jalgpall|football|\bklubi\b|\bclub\b|e-?pood|\be-?apteek|veebipood|online|\b(as|oü|grupp|group)\s*$|eesti\s+(as|oü)\b|"
                     r"\beesti\s*$|\bee\s*$|peremarketid|\batm\b|pangaautomaat|\bit\s*$|pakkimis|tootmine|tehas|factory|warehouse", re.I)
OV_MIN_CONF = {"padel": 0.5}  # muudel 0.75
OV_PADEL_SKIP = re.compile(r"\bliit\b|pood\b|shop\b|store\b|padellino|\boü\s*$", re.I)
RADIUS = {"fuel": 150, "fuelonly": 150, "groc": 80, "padel": 150}  # OSM: sama keti kirjed lähemal kui see on sama koht
# Overture: koordinaadid on sageli aadressi järgi ja võivad olla sadu meetreid nihkes, seega suurem raadius
OV_RADIUS = {"groc": 300, "alco": 300, "fuel": 300, "fuelonly": 300, "auto": 300, "pharm": 400, "optic": 300, "fast": 350,
             "bank": 300, "gym": 300, "padel": 300, "diy": 500, "cloth": 500, "elec": 500, "sport": 500, "book": 500, "beauty": 500, "pet": 500}


def chain_for(texts, kind=None, ov_cat=None):
    """Kett nime/brändi/operaatori järgi; kind (OSM) või ov_cat (Overture) peab sobima keti rühmaga."""
    t = " | ".join(x for x in texts if x)
    if not t:
        return None
    for n, g, c, rx in _RX:
        if rx.search(t):
            if kind is not None and kind not in K[g]:
                continue
            if ov_cat is not None and ov_cat not in OV[g]:
                continue
            return n, g, c
    return None


def dist(a, b, c, d):
    kx = 111320 * math.cos(math.radians((a + c) / 2))
    return math.hypot((a - c) * 111320, (b - d) * kx)


class Grid:
    def __init__(self):
        self.g = defaultdict(list)

    def add(self, lat, lon, item):
        self.g[(int(lat * 100), int(lon * 50))].append((lat, lon, item))

    def near(self, lat, lon, r):
        """Lähim kirje r meetri raadiuses või None."""
        gy, gx = int(lat * 100), int(lon * 50)
        best, bd = None, r
        for y in (gy - 1, gy, gy + 1):
            for x in (gx - 1, gx, gx + 1):
                for la, lo, it in self.g.get((y, x), ()):
                    d = dist(lat, lon, la, lo)
                    if d <= bd:
                        best, bd = it, d
        return best


KIND_RANK = {"fuel": 0, "supermarket": 0, "pharmacy": 0, "fast_food": 0, "doityourself": 0, "bank": 0}


def norm_brand(b):
    return re.sub(r"\s+", " ", (b or "").strip())


# Kettide määratluste versioon: kui ketid või mustrid muutuvad, loetakse Overture uuesti ka sama väljalaske korral.
VERSION = __import__("hashlib").sha1(repr(CHAINS).encode()).hexdigest()[:10]
