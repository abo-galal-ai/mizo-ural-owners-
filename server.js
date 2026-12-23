'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const UPLOADS_DIR = path.resolve(process.env.UPLOADS_DIR || path.join(ROOT, 'uploads'));
const DB_PATH = path.join(DATA_DIR, 'mizo_ural.db');
const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10MB for base64 image uploads
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';

if (ADMIN_PASSWORD.length < 32) {
  throw new Error('ADMIN_PASSWORD must be set to a random secret of at least 32 characters');
}

for (const dir of [PUBLIC_DIR, DATA_DIR, UPLOADS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

/* ==================== DATABASE INIT ==================== */
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS members (
    id TEXT PRIMARY KEY,
    name_ar TEXT NOT NULL,
    name_en TEXT NOT NULL,
    city_ar TEXT NOT NULL,
    city_en TEXT NOT NULL,
    phone TEXT NOT NULL DEFAULT '',
    garage TEXT NOT NULL DEFAULT '',
    verified INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS products (
    id TEXT PRIMARY KEY,
    sku TEXT NOT NULL DEFAULT '',
    title_ar TEXT NOT NULL,
    title_en TEXT NOT NULL,
    category TEXT NOT NULL,
    model TEXT NOT NULL,
    condition TEXT NOT NULL,
    price REAL NOT NULL,
    stock INTEGER NOT NULL DEFAULT 0,
    low_stock_at INTEGER NOT NULL DEFAULT 3,
    city_ar TEXT NOT NULL DEFAULT '',
    city_en TEXT NOT NULL DEFAULT '',
    seller_id TEXT NOT NULL,
    seller_name TEXT NOT NULL DEFAULT '',
    seller_phone TEXT NOT NULL DEFAULT '',
    desc_ar TEXT NOT NULL DEFAULT '',
    desc_en TEXT NOT NULL DEFAULT '',
    art TEXT NOT NULL DEFAULT 'engine_pistons',
    photo TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    date INTEGER NOT NULL,
    buyer_name TEXT NOT NULL,
    buyer_phone TEXT NOT NULL,
    buyer_city TEXT NOT NULL DEFAULT '',
    delivery_method TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    shipping_fee REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL,
    items_json TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS offers (
    id TEXT PRIMARY KEY,
    date INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    product_title_ar TEXT NOT NULL,
    product_title_en TEXT NOT NULL,
    seller_id TEXT NOT NULL,
    buyer_name TEXT NOT NULL,
    buyer_phone TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    qty INTEGER NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending'
  );

  CREATE TABLE IF NOT EXISTS stock_logs (
    id TEXT PRIMARY KEY,
    date INTEGER NOT NULL,
    product_id TEXT NOT NULL,
    product_title_ar TEXT NOT NULL,
    product_title_en TEXT NOT NULL,
    type TEXT NOT NULL,
    delta INTEGER NOT NULL,
    new_stock INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT ''
  );
`);

function defaultSettings() {
  return {
    appNameAr: 'ميزو ملاك الاورال الروسي',
    appNameEn: 'Mizo Russian Ural Owners',
    appSubtitleAr: 'سوق الدراجات وقطع الغيار وإدارة المخزون',
    appSubtitleEn: 'Motorcycles, Spare Parts & Live Inventory Marketplace',
    supportWhatsapp: '01149482020',
    usdRate: 50,
    shippingFee: 150,
    logoData: '',
    models: [
      'All Models / كل الموديلات',
      'Ural Gear Up 750',
      'Ural Tourist 650',
      'Ural Patrol 750',
      'Ural M-72 (Classic)',
      'Ural M-63 / M-67',
      'Ural cT / Solo',
      'Dnepr / Ural 650'
    ]
  };
}

function seedDatabase() {
  const now = Date.now();
  db.exec('DELETE FROM stock_logs; DELETE FROM offers; DELETE FROM orders; DELETE FROM products; DELETE FROM members; DELETE FROM settings;');

  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('app', JSON.stringify(defaultSettings()));

  const insMember = db.prepare('INSERT INTO members (id, name_ar, name_en, city_ar, city_en, phone, garage, verified, created_at) VALUES (?,?,?,?,?,?,?,?,?)');
  const members = [
    ['m1', 'ميزو — مؤسس الجروب', 'Mizo — Group Founder', 'القاهرة', 'Cairo', '01149482020', 'Ural Gear Up 750 (2019)', 1, now],
    ['m2', 'أحمد المنصوري', 'Ahmed El-Mansoury', 'الإسكندرية', 'Alexandria', '01223456789', 'Ural M-72 (1956)', 1, now],
    ['m3', 'كريم الجزار', 'Karim El-Gazzar', 'الجيزة', 'Giza', '01119876543', 'Ural Tourist 650 (1998)', 1, now],
    ['m4', 'محمود الدمنهوري', 'Mahmoud El-Damanhoury', 'المنصورة', 'Mansoura', '01554321098', 'Ural Patrol 750 (2016)', 0, now]
  ];
  for (const m of members) insMember.run(...m);

  const insProd = db.prepare(`INSERT INTO products (
    id, sku, title_ar, title_en, category, model, condition, price, stock, low_stock_at,
    city_ar, city_en, seller_id, seller_name, seller_phone, desc_ar, desc_en, art, photo, active, created_at
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);

  const products = [
    ['p1', 'URL-GU-2019', 'دراجة أورال جير أب 750 سايد كار (2WD) 2019', 'Ural Gear Up 750 Sidecar (2WD) 2019', 'motorcycles', 'Ural Gear Up 750', 'used_excellent', 485000, 1, 1, 'القاهرة', 'Cairo', 'm1', 'ميزو — مؤسس الجروب', '01149482020', 'حالة ممتازة جداً، دفع ثنائي 2WD للرمال والطرق الوعرة، لون زيتي مط، ماشية 42,000 كم، مع الصندوق المعدني والكفرة الاستبن والترخيص ساري.', 'Excellent condition, 2WD off-road ready, matte olive green, 42,000 km. Includes metal ammo box, spare wheel, and valid registration.', 'sidecar_bike', '', 1, now - 7200000],
    ['p2', 'URL-M72-1956', 'أورال M-72 كلاسيك مرمم بالكامل 1956', 'Ural M-72 Classic Fully Restored 1956', 'motorcycles', 'Ural M-72 (Classic)', 'refurbished', 340000, 1, 1, 'الإسكندرية', 'Alexandria', 'm2', 'أحمد المنصوري', '01223456789', 'تحفة للمقتنين، موتور فلات هيد 750cc أعيد تجميعه بقطع روسية أصلية، دهان أسود بخطوط ذهبية كلاسيك.', 'Collector-grade vintage flathead 750cc boxer, restored with original Russian parts, black with gold pinstripes.', 'classic_bike', '', 1, now - 18000000],
    ['p3', 'URL-TR-1998', 'أورال توريست 650 موديل 1998 بالسايد كار', 'Ural Tourist 650 (1998) with Sidecar', 'motorcycles', 'Ural Tourist 650', 'used_good', 165000, 1, 1, 'الجيزة', 'Giza', 'm3', 'كريم الجزار', '01119876543', 'موتور شغال وناعم، زجاج أمامي للسايد كار، إطارات جديدة، جاهزة للسفر.', 'Smooth running 650cc engine, sidecar windshield included, fresh tires, ready for touring.', 'sidecar_bike', '', 1, now - 32400000],
    ['p4', 'ENG-PST-78', 'طقم بساتم وشنابر روسي أصلي 78مم', 'Genuine Russian Piston & Ring Set (78mm)', 'engine', 'Dnepr / Ural 650', 'new', 3200, 14, 4, 'القاهرة', 'Cairo', 'm1', 'ميزو — مؤسس الجروب', '01149482020', 'طقم كامل يشمل بستمين + شنابر + بنوز + تيلة. مناسب لأورال 650 و M-67 ودنيبر.', 'Complete kit: 2 pistons, rings, wrist pins, and circlips. Fits Ural 650, M-67, and Dnepr.', 'engine_pistons', '', 1, now - 50400000],
    ['p5', 'ENG-K68-PR', 'كاربراتير K-68 أصلي (زوج يمين وشمال)', 'Original K-68 Carburetor Pair (L/R)', 'engine', 'All Models / كل الموديلات', 'new', 4850, 6, 3, 'القاهرة', 'Cairo', 'm1', 'ميزو — مؤسس الجروب', '01149482020', 'كاربراتيرات بيكار K-68 أصلية مضبوطة على الأورال 650/750 لثبات السانسيه.', 'Genuine Pekar K-68 carburetor pair tuned for smooth idle on Ural 650/750.', 'carburetor', '', 1, now - 72000000],
    ['p6', 'DRV-GBX-4R', 'فتيس أورال 4 سرعات + مارش خلفي', 'Ural 4-Speed Gearbox w/ Reverse', 'drivetrain', 'Ural M-63 / M-67', 'refurbished', 18500, 2, 3, 'الجيزة', 'Giza', 'm3', 'كريم الجزار', '01119876543', 'مجدد بالكامل، رولمان بلي وأويل سيل جديد، مجرّب وجاهز للتركيب المباشر.', 'Fully rebuilt with new bearings and oil seals, bench-tested and ready to bolt on.', 'gearbox', '', 1, now - 93600000],
    ['p7', 'DRV-FD-935', 'كرونة دفرنس نهائي نسبة 9/35', 'Final Drive Assembly (9/35 Ratio)', 'drivetrain', 'Ural Gear Up 750', 'refurbished', 14200, 3, 3, 'الإسكندرية', 'Alexandria', 'm2', 'أحمد المنصوري', '01223456789', 'تروس صلب روسي أصلية بنسبة 9/35 المناسبة للطرق السريعة مع السايد كار.', 'Russian hardened steel ring & pinion 9/35 ratio ideal for highway cruising.', 'final_drive', '', 1, now - 115200000],
    ['p8', 'ELC-IGN-12V', 'طقم إشعال إلكتروني روسي 12 فولت', 'Russian 12V Electronic Ignition Kit', 'electrical', 'Dnepr / Ural 650', 'new', 2950, 9, 3, 'المنصورة', 'Mansoura', 'm4', 'محمود الدمنهوري', '01554321098', 'بديل نهائي للأبلاتين والكوندنسر، يعطي شرارة قوية ودوارة فورية.', 'Maintenance-free replacement for contact points with reliable cold starts.', 'ignition', '', 1, now - 144000000],
    ['p9', 'ELC-ALT-150', 'دينامو أورال 12 فولت 150 وات أصلي', 'Ural 12V 150W Alternator Generator', 'electrical', 'Ural M-63 / M-67', 'used_excellent', 6400, 4, 2, 'القاهرة', 'Cairo', 'm1', 'ميزو — مؤسس الجروب', '01149482020', 'مفحوص بالكامل ويشحن بثبات، مع الكتاوت المدمج وترس الدوران.', 'Tested steady output, includes integrated regulator and drive gear.', 'alternator', '', 1, now - 172800000],
    ['p10', 'BDY-EXH-CHR', 'طقم شكمان كروم روسي (زوج يمين وشمال)', 'Chrome Dual Exhaust Muffler Set (Pair)', 'body', 'All Models / كل الموديلات', 'new', 7800, 5, 2, 'الإسكندرية', 'Alexandria', 'm2', 'أحمد المنصوري', '01223456789', 'خامة صلب سميكة مطلي كروم عالي الجودة مع كاتم صوت أصلي.', 'Heavy-gauge steel with polished chrome finish delivering the classic boxer tone.', 'exhaust', '', 1, now - 194400000],
    ['p11', 'BDY-SEAT-SC', 'مقعد جلد كلاسيك مبطن للسايد كار', 'Classic Quilted Sidecar Seat Cushion', 'body', 'All Models / كل الموديلات', 'new', 3900, 7, 2, 'الجيزة', 'Giza', 'm3', 'كريم الجزار', '01119876543', 'جلد مقاوم للماء والشمس بتفصيل يدوي مريح مع قاعدة خشب معالج.', 'Weather-resistant hand-stitched seat with reinforced marine backing board.', 'seat', '', 1, now - 216000000],
    ['p12', 'TIR-400-19', 'إطار روسي نقشة جبلية 4.00-19', 'Heavy-Duty Off-Road Tire 4.00-19', 'tires', 'All Models / كل الموديلات', 'new', 2650, 11, 3, 'المنصورة', 'Mansoura', 'm4', 'محمود الدمنهوري', '01554321098', 'نقشة قوية للأسفلت والرمال، يتحمل وزن السايد كار، مناسب لجميع جنوط 19 بوصة.', 'Dual-sport tread built for sidecar loads, fits all 19-inch Ural spoked wheels.', 'tire', '', 1, now - 244800000],
    ['p13', 'TIR-CBL-KIT', 'طقم أسلاك فرامل وكلاتش ودبرياج أصلي', 'Original Brake & Clutch Cable Kit (4 pcs)', 'tires', 'Dnepr / Ural 650', 'new', 1150, 0, 3, 'القاهرة', 'Cairo', 'm1', 'ميزو — مؤسس الجروب', '01149482020', 'طقم 4 كابلات كامل بغلاف معدني مقوى ضد الصدأ. نفذت الدفعة الحالية وجارٍ التزويد.', '4-piece braided steel cable set. Currently sold out — restock arriving soon.', 'cables', '', 1, now - 270000000],
    ['p14', 'ACC-SHK-HD', 'مساعدين خلفية أورال هيدروليك مقواة (زوج)', 'Heavy-Duty Hydraulic Rear Shocks (Pair)', 'tires', 'Ural Gear Up 750', 'new', 5200, 8, 2, 'القاهرة', 'Cairo', 'm1', 'ميزو — مؤسس الجروب', '01149482020', 'تعديل مسبق للسوستة (5 درجات)، مثالية للأحمال العالية والطرق غير الممهدة.', '5-step preload adjustable shocks engineered for heavy sidecar cargo.', 'shocks', '', 1, now - 288000000],
    ['p15', 'ELC-LMP-M72', 'فانوس أمامي كلاسيك مع عداد سرعة مدمج', 'Classic Headlamp Housing w/ Speedometer', 'electrical', 'Ural M-72 (Classic)', 'new', 4100, 2, 3, 'الإسكندرية', 'Alexandria', 'm2', 'أحمد المنصوري', '01223456789', 'تصميم روسي أصيل مع عداد سرعة كم/س ولمبات 12 فولت ومفتاح إضاءة علوي.', 'Vintage Soviet bucket design with integrated km/h speedometer and 12V optics.', 'headlamp', '', 1, now - 309600000],
    ['p16', 'ACC-BOX-OD', 'صندوق عدة جانبي معدن للأورال (أخضر زيتي)', 'Metal Sidecar Ammo/Tool Box (Olive Drab)', 'accessories', 'All Models / كل الموديلات', 'new', 1950, 10, 3, 'المنصورة', 'Mansoura', 'm4', 'محمود الدمنهوري', '01554321098', 'جوان كاوتش مانع للماء والغبار مع قفل معدني قوي للتثبيت على جانب السايد كار.', 'Water-sealed rubber gasket with heavy latch for mounting on any Ural sidecar.', 'toolbox', '', 1, now - 345600000]
  ];
  for (const p of products) insProd.run(...p);

  db.prepare(`INSERT INTO orders (id, date, buyer_name, buyer_phone, buyer_city, delivery_method, payment_method, shipping_fee, total, items_json)
    VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
    'ORD-1001', now - 64800000, 'خالد عبد الرحمن', '01099887766', 'طنطا', 'egyptShip', 'instapay', 150, 6550,
    JSON.stringify([{ productId: 'p4', titleAr: 'طقم بساتم وشنابر روسي أصلي 78مم', titleEn: 'Genuine Russian Piston & Ring Set (78mm)', qty: 2, price: 3200 }])
  );

  db.prepare(`INSERT INTO offers (id, date, product_id, product_title_ar, product_title_en, seller_id, buyer_name, buyer_phone, type, amount, qty, note, status)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    'OFR-201', now - 25200000, 'p6', 'فتيس أورال 4 سرعات + مارش خلفي', 'Ural 4-Speed Gearbox w/ Reverse', 'm3',
    'أحمد المنصوري', '01223456789', 'trade', 14000, 1, 'عرض بدل بدينامو 12V أصلي جديد + فرق سعر 14,000 ج.م', 'pending'
  );

  const insLog = db.prepare(`INSERT INTO stock_logs (id, date, product_id, product_title_ar, product_title_en, type, delta, new_stock, note) VALUES (?,?,?,?,?,?,?,?,?)`);
  insLog.run('log1', now - 64800000, 'p4', 'طقم بساتم وشنابر روسي أصلي 78مم', 'Genuine Russian Piston & Ring Set (78mm)', 'sale', -2, 14, 'ORD-1001');
  insLog.run('log2', now - 108000000, 'p13', 'طقم أسلاك فرامل وكلاتش ودبرياج أصلي', 'Original Brake & Clutch Cable Kit (4 pcs)', 'sale', -3, 0, 'Last batch sold');
  insLog.run('log3', now - 158400000, 'p16', 'صندوق عدة جانبي معدن للأورال (أخضر زيتي)', 'Metal Sidecar Ammo/Tool Box (Olive Drab)', 'restock', 5, 10, 'New shipment');
}

const existingCount = db.prepare('SELECT COUNT(*) AS c FROM members').get().c;
if (existingCount === 0) seedDatabase();

/* ==================== MAPPERS & HELPERS ==================== */
function getSettings() {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('app');
  if (!row) return defaultSettings();
  try { return Object.assign(defaultSettings(), JSON.parse(row.value)); }
  catch { return defaultSettings(); }
}

function mapMember(r) {
  return { id: r.id, nameAr: r.name_ar, nameEn: r.name_en, cityAr: r.city_ar, cityEn: r.city_en, phone: r.phone, garage: r.garage, verified: Boolean(r.verified) };
}

function mapProduct(r) {
  return {
    id: r.id, sku: r.sku, titleAr: r.title_ar, titleEn: r.title_en, category: r.category,
    model: r.model, condition: r.condition, price: r.price, stock: r.stock, lowStockAt: r.low_stock_at,
    cityAr: r.city_ar, cityEn: r.city_en, sellerId: r.seller_id, sellerName: r.seller_name,
    sellerPhone: r.seller_phone, descAr: r.desc_ar, descEn: r.desc_en, art: r.art,
    photo: r.photo, active: Boolean(r.active), createdAt: r.created_at
  };
}

function mapOrder(r) {
  return {
    id: r.id, date: r.date, buyerName: r.buyer_name, buyerPhone: r.buyer_phone, buyerCity: r.buyer_city,
    deliveryMethod: r.delivery_method, paymentMethod: r.payment_method, shippingFee: r.shipping_fee,
    total: r.total, items: JSON.parse(r.items_json || '[]')
  };
}

function mapOffer(r) {
  return {
    id: r.id, date: r.date, productId: r.product_id, productTitleAr: r.product_title_ar, productTitleEn: r.product_title_en,
    sellerId: r.seller_id, buyerName: r.buyer_name, buyerPhone: r.buyer_phone, type: r.type,
    amount: r.amount, qty: r.qty, note: r.note, status: r.status
  };
}

function mapLog(r) {
  return {
    id: r.id, date: r.date, productId: r.product_id, productTitleAr: r.product_title_ar,
    productTitleEn: r.product_title_en, type: r.type, delta: r.delta, newStock: r.new_stock, note: r.note
  };
}

function getBootstrap() {
  return {
    settings: getSettings(),
    members: db.prepare('SELECT * FROM members ORDER BY created_at ASC').all().map(mapMember),
    products: db.prepare('SELECT * FROM products ORDER BY created_at DESC').all().map(mapProduct),
    orders: db.prepare('SELECT * FROM orders ORDER BY date DESC').all().map(mapOrder),
    offers: db.prepare('SELECT * FROM offers ORDER BY date DESC').all().map(mapOffer),
    stockLogs: db.prepare('SELECT * FROM stock_logs ORDER BY date DESC LIMIT 80').all().map(mapLog)
  };
}

function getPublicBootstrap() {
  const data = getBootstrap();
  return { ...data, orders: [], offers: [], stockLogs: [] };
}

function requireAdmin(req, res) {
  const match = /^Bearer (.+)$/i.exec(req.headers.authorization || '');
  const supplied = Buffer.from(match ? match[1] : '');
  const expected = Buffer.from(ADMIN_PASSWORD);
  if (supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected)) return true;
  sendJson(res, 401, { error: 'Owner password required' });
  return false;
}

function saveBase64Image(dataUrl, prefix) {
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  if (dataUrl.startsWith('/uploads/')) return dataUrl;
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return '';
  const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new Error('Image exceeds 5MB limit');
  const filename = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buf);
  return `/uploads/${filename}`;
}

function insertLog(p, type, delta, note) {
  const id = 'log-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex');
  const date = Date.now();
  db.prepare(`INSERT INTO stock_logs (id, date, product_id, product_title_ar, product_title_en, type, delta, new_stock, note) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(id, date, p.id, p.title_ar || p.titleAr, p.title_en || p.titleEn, type, delta, p.stock, note || '');
  return { id, date, productId: p.id, productTitleAr: p.title_ar || p.titleAr, productTitleEn: p.title_en || p.titleEn, type, delta, newStock: p.stock, note: note || '' };
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function serveStaticFile(res, baseDir, relPath) {
  const safePath = path.normalize(path.join(baseDir, relPath));
  if (!safePath.startsWith(baseDir + path.sep) && safePath !== baseDir) {
    sendJson(res, 403, { error: 'Forbidden' });
    return true;
  }
  if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    return false;
  }
  const ext = path.extname(safePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(safePath).pipe(res);
  return true;
}

/* ==================== HTTP ROUTER ==================== */
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    return res.end();
  }

  try {
    // API Routes
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        db: 'sqlite',
        products: db.prepare('SELECT COUNT(*) AS c FROM products').get().c,
        orders: db.prepare('SELECT COUNT(*) AS c FROM orders').get().c,
        members: db.prepare('SELECT COUNT(*) AS c FROM members').get().c
      });
    }

    if (pathname === '/api/bootstrap' && req.method === 'GET') {
      return sendJson(res, 200, getPublicBootstrap());
    }

    if (pathname === '/api/admin/bootstrap' && req.method === 'GET') {
      if (!requireAdmin(req, res)) return;
      return sendJson(res, 200, getBootstrap());
    }

    if (pathname === '/api/settings' && req.method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const b = await readJsonBody(req);
      const cur = getSettings();
      const logo = b.logoData ? saveBase64Image(b.logoData, 'logo') : (b.logoData === '' ? '' : cur.logoData);
      const next = {
        appNameAr: String(b.appNameAr ?? cur.appNameAr).trim() || cur.appNameAr,
        appNameEn: String(b.appNameEn ?? cur.appNameEn).trim() || cur.appNameEn,
        appSubtitleAr: String(b.appSubtitleAr ?? cur.appSubtitleAr).trim(),
        appSubtitleEn: String(b.appSubtitleEn ?? cur.appSubtitleEn).trim(),
        supportWhatsapp: String(b.supportWhatsapp ?? cur.supportWhatsapp).trim(),
        usdRate: Math.max(1, Number(b.usdRate ?? cur.usdRate) || 50),
        shippingFee: Math.max(0, Number(b.shippingFee ?? cur.shippingFee) || 0),
        logoData: logo,
        models: Array.isArray(b.models) && b.models.length ? b.models.map(String) : cur.models
      };
      db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('app', JSON.stringify(next));
      return sendJson(res, 200, next);
    }

    if (pathname === '/api/products' && req.method === 'GET') {
      return sendJson(res, 200, db.prepare('SELECT * FROM products ORDER BY created_at DESC').all().map(mapProduct));
    }

    if (pathname === '/api/products' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const b = await readJsonBody(req);
      const titleAr = String(b.titleAr || '').trim();
      const price = Number(b.price);
      const stock = Math.max(0, Math.floor(Number(b.stock) || 0));
      if (!titleAr || isNaN(price) || price <= 0) return sendJson(res, 400, { error: 'Valid titleAr and price are required' });

      const id = 'p-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex');
      const photo = saveBase64Image(b.photo, 'prod');
      const row = {
        id,
        sku: String(b.sku || '').trim() || ('URL-' + Math.floor(1000 + Math.random() * 9000)),
        title_ar: titleAr,
        title_en: String(b.titleEn || '').trim() || titleAr,
        category: String(b.category || 'engine'),
        model: String(b.model || 'All Models / كل الموديلات'),
        condition: String(b.condition || 'new'),
        price,
        stock,
        low_stock_at: Math.max(1, Math.floor(Number(b.lowStockAt) || 3)),
        city_ar: String(b.cityAr || '').trim(),
        city_en: String(b.cityEn || b.cityAr || '').trim(),
        seller_id: String(b.sellerId || 'm1'),
        seller_name: String(b.sellerName || '').trim(),
        seller_phone: String(b.sellerPhone || '').trim(),
        desc_ar: String(b.descAr || '').trim(),
        desc_en: String(b.descEn || b.descAr || '').trim(),
        art: String(b.art || 'engine_pistons'),
        photo,
        active: b.active === false ? 0 : 1,
        created_at: Date.now()
      };
      db.prepare(`INSERT INTO products (
        id, sku, title_ar, title_en, category, model, condition, price, stock, low_stock_at,
        city_ar, city_en, seller_id, seller_name, seller_phone, desc_ar, desc_en, art, photo, active, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        row.id, row.sku, row.title_ar, row.title_en, row.category, row.model, row.condition, row.price,
        row.stock, row.low_stock_at, row.city_ar, row.city_en, row.seller_id, row.seller_name,
        row.seller_phone, row.desc_ar, row.desc_en, row.art, row.photo, row.active, row.created_at
      );
      const log = insertLog(row, 'create', row.stock, 'New listing');
      return sendJson(res, 201, { product: mapProduct(row), log });
    }

    const prodStockMatch = pathname.match(/^\/api\/products\/([^/]+)\/stock$/);
    if (prodStockMatch && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(prodStockMatch[1]);
      const b = await readJsonBody(req);
      const cur = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!cur) return sendJson(res, 404, { error: 'Product not found' });
      const delta = Math.trunc(Number(b.delta) || 0);
      const nextStock = Math.max(0, cur.stock + delta);
      const realDelta = nextStock - cur.stock;
      db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(nextStock, id);
      cur.stock = nextStock;
      const log = realDelta !== 0 ? insertLog(cur, String(b.type || (realDelta > 0 ? 'restock' : 'manual')), realDelta, String(b.note || '')) : null;
      return sendJson(res, 200, { product: mapProduct(cur), log });
    }

    const prodMatch = pathname.match(/^\/api\/products\/([^/]+)$/);
    if (prodMatch && req.method === 'PUT') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(prodMatch[1]);
      const cur = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      if (!cur) return sendJson(res, 404, { error: 'Product not found' });
      const b = await readJsonBody(req);
      const photo = b.photo !== undefined ? (b.photo ? saveBase64Image(b.photo, 'prod') : '') : cur.photo;
      const nextStock = b.stock !== undefined ? Math.max(0, Math.floor(Number(b.stock) || 0)) : cur.stock;
      const upd = {
        sku: String(b.sku ?? cur.sku).trim(),
        title_ar: String(b.titleAr ?? cur.title_ar).trim() || cur.title_ar,
        title_en: String(b.titleEn ?? cur.title_en).trim() || cur.title_en,
        category: String(b.category ?? cur.category),
        model: String(b.model ?? cur.model),
        condition: String(b.condition ?? cur.condition),
        price: b.price !== undefined ? Math.max(1, Number(b.price) || cur.price) : cur.price,
        stock: nextStock,
        low_stock_at: b.lowStockAt !== undefined ? Math.max(1, Math.floor(Number(b.lowStockAt) || 3)) : cur.low_stock_at,
        city_ar: String(b.cityAr ?? cur.city_ar).trim(),
        city_en: String(b.cityEn ?? cur.city_en).trim(),
        seller_name: String(b.sellerName ?? cur.seller_name).trim(),
        seller_phone: String(b.sellerPhone ?? cur.seller_phone).trim(),
        desc_ar: String(b.descAr ?? cur.desc_ar).trim(),
        desc_en: String(b.descEn ?? cur.desc_en).trim(),
        art: String(b.art ?? cur.art),
        photo,
        active: b.active !== undefined ? (b.active ? 1 : 0) : cur.active
      };
      db.prepare(`UPDATE products SET
        sku=?, title_ar=?, title_en=?, category=?, model=?, condition=?, price=?, stock=?, low_stock_at=?,
        city_ar=?, city_en=?, seller_name=?, seller_phone=?, desc_ar=?, desc_en=?, art=?, photo=?, active=?
        WHERE id=?`).run(
        upd.sku, upd.title_ar, upd.title_en, upd.category, upd.model, upd.condition, upd.price, upd.stock, upd.low_stock_at,
        upd.city_ar, upd.city_en, upd.seller_name, upd.seller_phone, upd.desc_ar, upd.desc_en, upd.art, upd.photo, upd.active, id
      );
      const updatedRow = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
      const log = nextStock !== cur.stock ? insertLog(updatedRow, 'manual', nextStock - cur.stock, 'Edited') : null;
      return sendJson(res, 200, { product: mapProduct(updatedRow), log });
    }

    if (prodMatch && req.method === 'DELETE') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(prodMatch[1]);
      db.prepare('DELETE FROM products WHERE id = ?').run(id);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === '/api/orders' && req.method === 'POST') {
      const b = await readJsonBody(req);
      const itemsReq = Array.isArray(b.items) ? b.items : [];
      if (!itemsReq.length || !String(b.buyerName || '').trim() || !String(b.buyerPhone || '').trim()) {
        return sendJson(res, 400, { error: 'Buyer info and at least one item are required' });
      }
      const settings = getSettings();
      const shippingFee = b.deliveryMethod === 'egyptShip' ? Number(settings.shippingFee || 150) : 0;
      const orderId = 'ORD-' + Math.floor(1000 + Math.random() * 9000);

      db.exec('BEGIN IMMEDIATE');
      try {
        let total = shippingFee;
        const orderItems = [];
        for (const reqIt of itemsReq) {
          const p = db.prepare('SELECT * FROM products WHERE id = ?').get(String(reqIt.productId));
          const qty = Math.max(1, Math.floor(Number(reqIt.qty) || 1));
          if (!p || !p.active || p.stock < qty) {
            throw new Error(`Insufficient stock for ${p ? p.title_en : reqIt.productId}`);
          }
          const nextStock = p.stock - qty;
          db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(nextStock, p.id);
          p.stock = nextStock;
          insertLog(p, 'sale', -qty, orderId);
          orderItems.push({ productId: p.id, titleAr: p.title_ar, titleEn: p.title_en, qty, price: p.price });
          total += p.price * qty;
        }
        db.prepare(`INSERT INTO orders (id, date, buyer_name, buyer_phone, buyer_city, delivery_method, payment_method, shipping_fee, total, items_json)
          VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
          orderId, Date.now(), String(b.buyerName).trim(), String(b.buyerPhone).trim(), String(b.buyerCity || '').trim(),
          String(b.deliveryMethod || 'pickup'), String(b.paymentMethod || 'cod'), shippingFee, total, JSON.stringify(orderItems)
        );
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        return sendJson(res, 409, { error: err.message });
      }
      return sendJson(res, 201, getPublicBootstrap());
    }

    if (pathname === '/api/offers' && req.method === 'POST') {
      const b = await readJsonBody(req);
      const id = 'OFR-' + Math.floor(200 + Math.random() * 8000);
      const row = {
        id,
        date: Date.now(),
        product_id: String(b.productId || ''),
        product_title_ar: String(b.productTitleAr || ''),
        product_title_en: String(b.productTitleEn || ''),
        seller_id: String(b.sellerId || 'm1'),
        buyer_name: String(b.buyerName || ''),
        buyer_phone: String(b.buyerPhone || ''),
        type: String(b.type || 'price'),
        amount: Math.max(0, Number(b.amount) || 0),
        qty: Math.max(1, Math.floor(Number(b.qty) || 1)),
        note: String(b.note || '').trim(),
        status: 'pending'
      };
      db.prepare(`INSERT INTO offers (id, date, product_id, product_title_ar, product_title_en, seller_id, buyer_name, buyer_phone, type, amount, qty, note, status)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        row.id, row.date, row.product_id, row.product_title_ar, row.product_title_en, row.seller_id,
        row.buyer_name, row.buyer_phone, row.type, row.amount, row.qty, row.note, row.status
      );
      return sendJson(res, 201, mapOffer(row));
    }

    const offerDecMatch = pathname.match(/^\/api\/offers\/([^/]+)\/decision$/);
    if (offerDecMatch && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      const id = decodeURIComponent(offerDecMatch[1]);
      const b = await readJsonBody(req);
      const decision = b.decision === 'accepted' ? 'accepted' : 'rejected';
      const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(id);
      if (!offer || offer.status !== 'pending') return sendJson(res, 404, { error: 'Pending offer not found' });

      db.exec('BEGIN IMMEDIATE');
      try {
        if (decision === 'accepted') {
          const p = db.prepare('SELECT * FROM products WHERE id = ?').get(offer.product_id);
          if (p) {
            if (p.stock < offer.qty) throw new Error('Insufficient stock to accept offer');
            p.stock -= offer.qty;
            db.prepare('UPDATE products SET stock = ? WHERE id = ?').run(p.stock, p.id);
            insertLog(p, 'offer', -offer.qty, offer.id);
          }
          const orderId = 'ORD-' + Math.floor(1000 + Math.random() * 9000);
          db.prepare(`INSERT INTO orders (id, date, buyer_name, buyer_phone, buyer_city, delivery_method, payment_method, shipping_fee, total, items_json)
            VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
            orderId, Date.now(), offer.buyer_name, offer.buyer_phone || '-', 'Agreed Offer', 'pickup', 'cod', 0,
            offer.amount * offer.qty, JSON.stringify([{ productId: offer.product_id, titleAr: offer.product_title_ar, titleEn: offer.product_title_en, qty: offer.qty, price: offer.amount }])
          );
        }
        db.prepare('UPDATE offers SET status = ? WHERE id = ?').run(decision, id);
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        return sendJson(res, 409, { error: err.message });
      }
      return sendJson(res, 200, getBootstrap());
    }

    if (pathname === '/api/members' && req.method === 'POST') {
      const b = await readJsonBody(req);
      const id = String(b.id || ('m-' + Date.now()));
      const row = {
        id,
        name_ar: String(b.nameAr || '').trim(),
        name_en: String(b.nameEn || b.nameAr || '').trim(),
        city_ar: String(b.cityAr || '').trim(),
        city_en: String(b.cityEn || b.cityAr || '').trim(),
        phone: String(b.phone || '').trim(),
        garage: String(b.garage || 'Ural 650').trim(),
        verified: 0,
        created_at: Date.now()
      };
      if (!row.name_ar) return sendJson(res, 400, { error: 'Member name required' });
      db.prepare('INSERT INTO members (id, name_ar, name_en, city_ar, city_en, phone, garage, verified, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(row.id, row.name_ar, row.name_en, row.city_ar, row.city_en, row.phone, row.garage, row.verified, row.created_at);
      return sendJson(res, 201, mapMember(row));
    }

    if (pathname === '/api/reset' && req.method === 'POST') {
      if (!requireAdmin(req, res)) return;
      seedDatabase();
      return sendJson(res, 200, getBootstrap());
    }

    // Uploaded Images
    if (pathname.startsWith('/uploads/') && req.method === 'GET') {
      if (serveStaticFile(res, UPLOADS_DIR, decodeURIComponent(pathname.slice('/uploads/'.length)))) return;
      return sendJson(res, 404, { error: 'Upload not found' });
    }

    // Frontend Static Files
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
    if (serveStaticFile(res, PUBLIC_DIR, rel)) return;
    if (!pathname.startsWith('/api/') && serveStaticFile(res, PUBLIC_DIR, 'index.html')) return;

    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || 'Server error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Mizo Russian Ural Owners server running at http://${HOST}:${PORT}`);
  console.log(`SQLite DB: ${DB_PATH}`);
  console.log(`Uploads dir: ${UPLOADS_DIR}`);
});
