/**
 * PS Store Enhancer — what the store's own type label on a search tile means, in every store language.
 *
 * Read from live search pages in 17 store languages on 2026-12-16. A label that is not here is never used to hide
 * anything: the tile stays visible and the label goes to the diagnostics log, so it can be added.
 *   game   a game, a bundle of games, an edition or a demo
 *   addon  things for a game: add-ons, currency, costumes, tracks, …
 *   dlc    more of the game: levels, maps, episodes, season passes, …
 */
(function (root) {
  "use strict";

  const LABELS = {
    game: [
      "Game Bundle", "Premium Edition", "Pre-Order", "Demo",
      "حزمة الألعاب", "إصدار مميز", "عرض",
      "Paquete de juego", "Edición Premium",
      "Offre de jeu groupée", "Édition Premium", "Démo",
      "Spielpaket", "Premium-Edition",
      "Pacchetto di giochi", "Edizione Premium",
      "Pacote do jogo", "Edição premium",
      "Gamebundel",
      "Pakiet gier",
      "Oyun Paketi", "Premium Sürüm",
      "Игровой комплект", "Премиум-издание",
      "ゲームセット", "プレミアムエディション", "体験版",
      "게임 번들", "프리미엄 에디션", "체험판",
      "遊戲組合包", "高級版", "游戏套装", "豪华版"
    ],
    addon: [
      "Add-on", "Add-On Pack", "Virtual Currency", "Avatar", "Theme", "Item", "Costume", "Character", "Vehicle", "Track", "Soundtrack",
      "عنصر إضافي", "حزمة عناصر إضافية", "العملة الافتراضية", "العنصر", "زي", "شخصية", "مسار", "مسار صوتي",
      "Complemento", "Paquete de complementos", "Moneda virtual", "Artículo", "Vestimenta", "Personaje", "Vehículo", "Pista", "Banda sonora",
      "Extension", "Pack d'extensions", "Monnaie virtuelle", "Article", "Personnage", "Morceau", "Bande-son",
      "Add-on-Paket", "Virtuelle Währung", "Objekt", "Kostüm", "Charakter", "Fahrzeug", "Titel",
      "Contenuto aggiuntivo", "Pacchetto componenti aggiuntivi", "Valuta virtuale", "Elemento", "Personaggio", "Veicolo", "Traccia", "Colonna sonora",
      "Expansão", "Pacote de expansões", "Moeda virtual", "Roupas", "Personagem", "Veículo", "Faixa", "Trilha sonora",
      "Add-on-pakket", "Virtuele valuta", "Kostuum", "Personage", "Voertuig", "Nummer",
      "Dodatek", "Pakiet dodatków", "Waluta wirtualna", "Element", "Strój", "Postać", "Pojazd", "Utwór", "Ścieżka dźwiękowa",
      "Eklenti", "Eklenti Paketi", "Sanal Para", "Karakter", "Araç", "Parça", "Oyun Müziği",
      "Дополнение", "Пакет дополнений", "Виртуальная валюта", "Объект", "Костюм", "Персонаж", "Дорожка", "Звуковое сопровождение",
      "追加コンテンツ", "追加コンテンツパック", "ゲーム内通貨", "アイテム", "コスチューム", "キャラクター", "乗り物", "曲",
      "추가 콘텐츠", "추가 콘텐츠 팩", "가상 통화", "항목", "의상", "캐릭터", "차량", "트랙", "사운드트랙",
      "追加內容", "追加內容包", "物品", "服裝", "角色", "樂曲", "原聲帶",
      "追加内容", "追加内容包", "项目", "服装", "曲目", "原声带"
    ],
    dlc: [
      "Level", "Episode", "Season Pass", "Expansion", "DLC", "Map",
      "المستوى", "تذكرة الموسم", "خريطة",
      "Nivel", "Pase de temporada", "Mapa",
      "Niveau", "Épisode", "Abonnement saisonnier", "Carte",
      "Folge", "Karte",
      "Livello", "Episodio", "Pass per la stagione", "Mappa",
      "Nível", "Episódio", "Passe de temporada",
      "Seizoenspas", "Kaart",
      "Poziom", "Przepustka sezonowa",
      "Seviye", "Sezon Bileti", "Harita",
      "Уровень", "Сезонный пропуск", "Пакет карт",
      "レベル", "エピソード", "マップ",
      "레벨", "에피소드", "시즌 패스", "지도",
      "關卡", "升級", "章節", "季票", "地圖", "等级", "集", "地图"
    ]
  };

  const normalize = (label) => String(label || "").normalize("NFC").replace(/[’ʼ]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
  const KIND = new Map(Object.entries(LABELS).flatMap(([kind, list]) => list.map((l) => [normalize(l), kind])));

  /** @returns {"game"|"addon"|"dlc"|null} null for a label nobody has listed yet */
  const kindOf = (label) => KIND.get(normalize(label)) || null;

  const api = { LABELS, kindOf };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.PSETypes = api;
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this);
