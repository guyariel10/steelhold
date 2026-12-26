// The 24 missions of the campaign, and after them the bonus ones: open from the start, with every weapon. place: which world; waves: numbers for army.startWave (army_waves.json, made by simulation, wins when it is there); event: a disaster from events.js; unlock: a weapon that is new from this mission on.
export const PLACES = {warehouse: {dir: 'assets/', name: 'המחסן'}, border: {dir: 'assets/border/', name: 'הגבול'}, city: {dir: 'assets/city/', name: 'עיר הבירה'}};
const night = {exposure: .5, tint: [.72, .84, 1.12], sat: .85}, storm = {exposure: .6, tint: [.85, .92, 1.05], sat: .7, fog: .5};
export const MISSIONS = [
  {id: 'patrol', place: 'warehouse', name: 'סיור', brief: 'רחפנים ראשונים בדרך למחסן. עצרו אותם.', waves: [{drone: 3}, {drone: 5}]},
  {id: 'crawlers', place: 'warehouse', name: 'זוחלים', brief: 'הם רצים וקופצים. אל תתנו להם להתקרב.', unlock: 'smg', waves: [{crawler: 3, drone: 2}, {crawler: 5, drone: 3}]},
  {id: 'infantry', place: 'warehouse', name: 'חיל רגלים', brief: 'חיילים עם רובים. בנו רובוט משלכם בעמדה משמאל.', unlock: 'shotgun', waves: [{soldier: 3, drone: 2}, {soldier: 4, drone: 3}]},
  {id: 'blackout', place: 'warehouse', name: 'הפסקת חשמל', brief: 'הם ניתקו את החשמל. חפשו את העיניים האדומות.', event: 'blackout', waves: [{drone: 4, crawler: 3}, {drone: 5, soldier: 3}]},
  {id: 'quake', place: 'warehouse', name: 'רעידת אדמה', brief: 'האדמה רועדת והקרב נמשך. התרחקו מהמדפים.', event: 'quake', unlock: 'rifle', waves: [{soldier: 4, crawler: 3}, {soldier: 4, drone: 4, crawler: 3}]},
  {id: 'flank', place: 'warehouse', name: 'איגוף', brief: 'הם באים משני הצדדים, עם שריון.', waves: [{walker: 1, soldier: 4, drone: 3}, {walker: 2, soldier: 5, crawler: 4}]},
  {id: 'assault', place: 'warehouse', name: 'ההסתערות', brief: 'כל הכוח שלהם, בבת אחת.', unlock: 'launcher', waves: [{soldier: 6, drone: 4}, {walker: 2, soldier: 6, crawler: 5}, {walker: 3, soldier: 6, drone: 6}]},
  {id: 'warden', place: 'warehouse', name: 'השומר', brief: 'הליבה הזוהרת היא נקודת התורפה שלו.', waves: [{soldier: 5, drone: 4}, {boss: 1, soldier: 5, drone: 4}]},
  {id: 'border', place: 'border', name: 'הגבול', brief: 'הם פורצים את השער. אף אחד לא עובר את הקו.', waves: [{soldier: 5, drone: 3}, {soldier: 7, crawler: 4}, {walker: 1, soldier: 7, drone: 4}]},
  {id: 'armor', place: 'border', name: 'שריון', brief: 'טנקים בדרך. כוונו את משגר הטילים למטרה עד לנעילה.', unlock: 'rocket', waves: [{tank: 1, soldier: 4}, {tank: 2, soldier: 5, drone: 3}]},
  {id: 'sandstorm', place: 'border', name: 'סופת חול', brief: 'רואים רק כמה מטרים. הקשיבו.', event: 'sandstorm', waves: [{soldier: 5, crawler: 4}, {walker: 2, soldier: 5, crawler: 5}]},
  {id: 'landing', place: 'border', name: 'נחיתה', brief: 'ספינות נחיתה מורידות חיילים. המקלע הכבד מחכה לכם.', unlock: 'minigun', waves: [{dropship: 1, drone: 4}, {dropship: 2, soldier: 4, drone: 4}]},
  {id: 'jets', place: 'border', name: 'מטוסי קרב', brief: 'שמעתם אותם? תפסו מחסה, ואז הינעלו עליהם.', waves: [{jet: 1, soldier: 4}, {jet: 2, soldier: 5, drone: 3}, {jet: 2, tank: 1, soldier: 5}]},
  {id: 'lightning', place: 'border', name: 'סופת ברקים', brief: 'הברקים פוגעים בעמודים. אל תעמדו לידם.', event: 'lightning', grade: storm, waves: [{walker: 2, soldier: 5}, {tank: 1, walker: 1, soldier: 6, drone: 4}]},
  {id: 'tornado', place: 'border', name: 'טורנדו', brief: 'הוא מרים מכוניות ורובוטים. תנו לו לעבוד בשבילכם.', event: 'tornado', unlock: 'railgun', grade: storm, waves: [{tank: 1, soldier: 6}, {tank: 2, soldier: 6, crawler: 5}]},
  {id: 'breach', place: 'border', name: 'פריצת הגבול', brief: 'הכוח הראשי שלהם. כאן עוצרים אותם, או שהם נכנסים.', waves: [{tank: 2, soldier: 6, drone: 4}, {dropship: 1, jet: 1, soldier: 6}, {boss: 1, tank: 2, soldier: 6}]},
  {id: 'street', place: 'city', name: 'הרחוב הראשי', brief: 'הם בתוך הבירה. הגנו על בניין הממשלה.', waves: [{soldier: 7, drone: 4}, {walker: 2, soldier: 7, crawler: 5}, {tank: 1, soldier: 7}]},
  {id: 'drop', place: 'city', name: 'צניחה', brief: 'סמנו מטרה, והמטוסים שלנו יטפלו בה.', unlock: 'designator', waves: [{dropship: 2, drone: 5}, {dropship: 3, soldier: 5}]},
  {id: 'tsunami', place: 'city', name: 'צונאמי', brief: 'הים נסוג. ירו בששת המנעולים כדי לסגור את שערי ההצפה.', event: 'tsunami', waves: [{drone: 7}, {crawler: 6, soldier: 4}]},
  {id: 'fire', place: 'city', name: 'שריפה', brief: 'האש מתפשטת. ירו בברזי הכיבוי ובמכלי המים.', event: 'wildfire', waves: [{soldier: 6, drone: 5}, {walker: 2, soldier: 6}]},
  {id: 'meteor', place: 'city', name: 'גשם מטאורים', brief: 'שברי לוויין נופלים על העיר. פוצצו אותם באוויר.', event: 'debris', waves: [{drone: 6}, {soldier: 6, drone: 5}]},
  {id: 'whitenight', place: 'city', name: 'לילה לבן', brief: 'חושך, זרקורים ומטוסים.', grade: night, waves: [{jet: 2, soldier: 6}, {jet: 2, dropship: 2, drone: 5}, {jet: 3, tank: 1, soldier: 6}]},
  {id: 'siege', place: 'city', name: 'המצור', brief: 'הכול מכל הכיוונים. בנו את הצבא הגדול ביותר שלכם.', waves: [{tank: 2, soldier: 8, drone: 5}, {dropship: 2, jet: 2, soldier: 6}, {boss: 1, tank: 2, walker: 2, soldier: 6}]},
  {id: 'leviathan', place: 'city', name: 'לווייתן', brief: 'ספינת הפיקוד שלהם. ארבעה מנועים, ואז הליבה.', waves: [{soldier: 6, drone: 5, jet: 1}, {leviathan: 1, soldier: 6, drone: 4}]},
  {id: 'kaiju', place: 'city', name: 'גודזילה', brief: 'צבא אחר שלח מפלצת ברזל. ירו בליבה הזוהרת, וכשהפה שלה נטען זוזו הצידה.', waves: [{soldier: 4, drone: 4}, {kaiju: 1, drone: 3}, {soldier: 8, drone: 5, walker: 1}]},
  {id: 'asteroid', place: 'border', name: 'אסטרואיד', brief: 'משהו נופל מהשמיים. אספו את הנוזל והזריקו אותו לנשק.', waves: [{drone: 3}, {roach: 16}, {roach: 24, soldier: 5}]},
  {id: 'open', place: 'city', name: 'עולם פתוח', brief: 'לכו לאן שתרצו בעיר. האויב לא מפסיק להגיע.', open: true, waves: [{soldier: 4, drone: 3}, {soldier: 5, crawler: 4, walker: 1}, {roach: 14, drone: 3}, {kaiju: 1, soldier: 4}, {soldier: 7, drone: 4, walker: 1}, {tank: 1, soldier: 6}]},
];
export const BONUS = 24;
export const FIRST = Object.keys(PLACES).map(p => MISSIONS.findIndex(m => m.place === p));
// everything found up to the furthest mission; replays keep it
export const unlockedAt = far => ['pistol', 'magnum', 'flamer', 'tesla', ...MISSIONS.slice(0, far + 1).map(m => m.unlock).filter(Boolean)];
