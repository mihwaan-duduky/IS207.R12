const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const rules = require('../backend/rules');
const Payment = require('../nguoi-1-frontend/payment.js');
const app = require('../server');

const ROOT = path.join(__dirname, '..');

function runSyntaxChecks() {
  const dirs = [
    path.join(ROOT, 'backend'),
    path.join(ROOT, 'backend', 'routes'),
    path.join(ROOT, 'nguoi-1-frontend')
  ];
  const files = [path.join(ROOT, 'server.js')];

  for (const dir of dirs) {
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith('.js') || entry.endsWith('.cjs')) {
        if (dir.endsWith('vendor') || entry === 'qrcode.js') continue;
        files.push(path.join(dir, entry));
      }
    }
  }

  for (const file of files) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }
  return files.length;
}

function runRuleTests() {
  const depositCases = [
    [60, 50000],
    [120, 50000],
    [135, 50000],
    [150, 50000],
    [151, 100000],
    [180, 100000],
    [225, 150000]
  ];
  for (const [minutes, expected] of depositCases) {
    assert.equal(rules.calculateDeposit(minutes), expected);
  }
  for (const bad of [0, -10, 1.5, NaN]) {
    assert.throws(() => rules.calculateDeposit(bad));
  }

  assert.equal(rules.hasOverlap(100, 200, 200, 300), false);
  assert.equal(rules.hasOverlap(100, 250, 200, 300), true);

  assert.throws(() => rules.parseSlot('2030-02-30', '18:00', '20:00', { now: 0 }));
  assert.throws(() => rules.parseSlot('2030-02-20', '18:00', '17:00', { now: 0 }));
  assert.throws(() => rules.parseSlot('2030-02-20', '04:00', '06:00', { now: 0 }));
  assert.throws(() => rules.parseSlot('2030-02-20', '21:00', '23:30', { now: 0 }));
  const validSlot = rules.parseSlot('2030-02-20', '18:00', '20:00', { now: 0 });
  assert.equal(validSlot.minutes, 120);

  const nowMs = new Date('2030-02-20T18:00:00+07:00').getTime();
  assert.throws(() => rules.parseSlot('2030-02-20', '18:00', '19:00', { now: nowMs, allowNow: false }));
  assert.equal(rules.parseSlot('2030-02-20', '18:00', '19:00', { now: nowMs, allowNow: true }).minutes, 60);

  const transferContent = 'SNBK101ABCD';
  const qrPayload = rules.buildVietQrPayload(150000, transferContent);
  assert.equal(
    Payment.payload({ total: 150000, transferContent, paymentQrPayload: qrPayload }),
    qrPayload
  );

  const hash = rules.hashPassword('MatKhau123');
  assert.equal(rules.verifyPassword('MatKhau123', hash), true);
  assert.equal(rules.verifyPassword('SaiMatKhau', hash), false);
  assert.equal(rules.verifyPassword('MatKhau123', 'invalid'), false);

  assert.equal(rules.detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])).mime, 'image/jpeg');
  assert.equal(rules.detectImageType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])).mime, 'image/png');
  assert.equal(rules.detectImageType(Buffer.from('RIFF1234WEBP')).mime, 'image/webp');
  assert.equal(rules.detectImageType(Buffer.from('not-an-image-file')), null);

  const startMs = 1_000_000_000_000;
  assert.equal(rules.calculateCancellationRefund(startMs, 50000, 15000, startMs - 120 * 60000).refundAmount, 65000);
  assert.equal(rules.calculateCancellationRefund(startMs, 50000, 15000, startMs - 119 * 60000).refundAmount, 0);

  assert.equal(rules.hashPayload({ a: 1, b: 2 }), rules.hashPayload({ b: 2, a: 1 }));
  assert.equal(rules.mapRole('QuanLy'), 'admin');
  assert.equal(rules.mapRole('NhanVien'), 'staff');
  assert.equal(rules.mapRole('KhachHang'), 'customer');
  assert.equal(rules.mapBookingStatus('Chờ cọc', null), 'holding');
  assert.equal(rules.mapBookingStatus('Đã hủy', 'Hết thời gian giữ chỗ 15 phút'), 'expired');
  assert.equal(rules.mapBookingStatus('Đã hủy', 'Bận việc'), 'cancelled');
}

function runSqlStructureCheck() {
  const sqlText = fs.readFileSync(path.join(ROOT, 'database', 'setup.sql'), 'utf8');
  const requiredObjects = [
    'dbo.VaiTro',
    'dbo.NguoiDung',
    'dbo.GoiMembership',
    'dbo.DangKyMembership',
    'dbo.SanCauLong',
    'dbo.PhieuDatSan',
    'dbo.ChiTietGhepSan',
    'dbo.SanPhamDichVu',
    'dbo.ChiTietDichVuDatSan',
    'dbo.DonHang',
    'dbo.ChiTietDonHang',
    'dbo.PhieuNhapHang',
    'dbo.ChiTietPhieuNhap',
    'dbo.GiaoDichThanhToan',
    'dbo.KhieuNai',
    'dbo.CauHinhSan',
    'dbo.PhienDangNhap',
    'dbo.IdempotencyLog',
    'dbo.LienHe',
    'dbo.TepTaiLen',
    'dbo.BaoGiaQuyetToan',
    'dbo.GiaoDichNganHang',
    'dbo.fn_TinhTienCocSan',
    'dbo.trg_TraDungCuThue_HoanKho',
    'dbo.sp_HuyDatSan',
    'dbo.sp_GiaiPhongSanHetHanGiuCho',
    'khach@sannha.vn',
    'nhanvien@sannha.vn',
    'admin@sannha.vn'
  ];

  for (const name of requiredObjects) {
    assert.ok(sqlText.includes(name), `setup.sql missing ${name}`);
  }
}

async function runHttpSmokeTests() {
  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const home = await fetch(`${baseUrl}/`);
    assert.equal(home.status, 200);
    assert.ok((home.headers.get('content-type') || '').includes('text/html'));

    for (const page of ['order.html', 'contact.html', 'complaint.html']) {
      const res = await fetch(`${baseUrl}/${page}`);
      assert.equal(res.status, 200, `${page} did not return 200`);
    }

    const me = await fetch(`${baseUrl}/api/auth/me`);
    assert.equal(me.status, 401);
    assert.ok((me.headers.get('content-type') || '').includes('application/json'));

    const staff = await fetch(`${baseUrl}/api/staff/inventory`);
    assert.equal(staff.status, 401);

    const notFound = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(notFound.status, 404);
    const nfBody = await notFound.json();
    assert.ok(typeof nfBody.message === 'string');

    const badReg = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'a@b.vn', password: '123', terms: false })
    });
    assert.equal(badReg.status, 400);

    const badContact = await fetch(`${baseUrl}/api/contacts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fullName: 'A', email: 'bad', phone: '12', message: 'short' })
    });
    assert.equal(badContact.status, 400);

    const badWebhook = await fetch(`${baseUrl}/api/webhooks/bank`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactionId: 'T1', transferContent: 'SN1', amount: 50000 })
    });
    assert.equal(badWebhook.status, 401);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

(async () => {
  const checkedCount = runSyntaxChecks();
  runRuleTests();
  runSqlStructureCheck();
  await runHttpSmokeTests();
  console.log(`Passed backend verification: ${checkedCount} JS syntax checks, rules, SQL schema, and HTTP smoke tests.`);
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
