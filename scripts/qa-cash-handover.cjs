const fs = require('node:fs');
const assert = require('node:assert/strict');
const path = require('node:path');
const os = require('node:os');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
const { chromium } = createRequire(root + '/package.json')('playwright');
const { createShift, session } = require('./qa-cash-handover-fixtures.cjs');
const base = process.env.QA_STAFF_URL || 'http://127.0.0.1:3111';
const out = process.env.QA_OUTPUT || path.join(os.tmpdir(), 'mazetto-phone-cash-qa');
fs.mkdirSync(out, { recursive: true });
const results = [];
(async () => {
  const browser = await chromium.launch(process.env.QA_CHROMIUM ? { executablePath: process.env.QA_CHROMIUM } : {});
  try {
    for (const width of [320, 390, 1440]) {
      for (const role of ['KITCHEN', 'COURIER', 'CASHIER']) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
        const shift = createShift();
        shift.outgoingCashTransfers = [];
        const pending = [{ id: 't-in', amount: '50000', createdAt: new Date().toISOString(), fromShift: { employee: { firstName: 'Test', lastName: 'Xodim' } } }];
        const permissions = ['SHIFT_VIEW_OWN', 'SHIFT_OPEN', 'SHIFT_CLOSE', 'CASH_TRANSACTION_CREATE'];
        if (role === 'CASHIER') permissions.push('POS_USE');
        await context.addInitScript(value => localStorage.setItem('mazetto.auth.session', JSON.stringify(value)), { ...session, user: { ...session.user, roles: [role], permissions } });
        let receiverAvailable = false;
        const reads = [], transferWrites = [], unexpectedWrites = [], errors = [];
        await context.route('**/*', async route => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.pathname.includes('/api/v1/')) {
            const api = url.pathname.replace('/api/v1', '');
            const ok = data => route.fulfill({ json: { success: true, data } });
            if (request.method() === 'GET') {
              reads.push(api);
              if (api === '/cash-register/shift') return ok(shift);
              if (api === '/cash-register/transfers/pending') return ok(pending);
              if (api === '/cash-register/transfers/receivers') return ok(receiverAvailable ? [{ shiftId: 's-receiver', employeeId: 'receiver', firstName: 'QA', lastName: 'Kassir', employeeCode: 'QA-CASHIER' }] : []);
              if (api === '/branches') return ok([shift.branch]);
              return ok([]);
            }
            if (api === '/devices/heartbeat') return ok({ accepted: true });
            if (api === '/cash-register/transfers') {
              const body = request.postDataJSON();
              transferWrites.push({ api, body });
              const amount = body.amount;
              shift.expectedCash = String(Number(shift.expectedCash) - amount);
              shift.outgoingCashTransfers.push({ id: 't-out', amount: String(amount), status: 'PENDING', createdAt: new Date().toISOString() });
              return ok(shift.outgoingCashTransfers.at(-1));
            }
            if (/\/transfers\/t-in\/(accept|reject)$/.test(api)) {
              transferWrites.push({ api, body: request.postDataJSON() });
              pending.length = 0;
              return ok({});
            }
            unexpectedWrites.push({ api, body: request.postDataJSON() });
            return route.fulfill({ status: 409, json: { success: false, error: { message: 'QA: bu amal taqiqlangan' } } });
          }
          return ['GET', 'HEAD', 'OPTIONS'].includes(request.method()) ? route.continue() : route.abort();
        });
        const page = await context.newPage();
        page.on('pageerror', e => errors.push(e.message));
        await page.goto(base + '/shift', { waitUntil: 'networkidle' });
        await page.getByRole('heading', { name: 'Kassirga pul topshirish' }).waitFor();
        assert.equal(reads.includes('/cash-register/transfers/pending'), role === 'CASHIER');
        const section = page.getByRole('region', { name: 'Pul topshirish', exact: true });
        const status = section.getByRole('status');
        await status.getByText("Shu filialda ochiq kassir smenasi yo'q.", { exact: true }).waitFor();
        const unavailable = await status.evaluate(node => ({
          bg: getComputedStyle(node).backgroundColor,
          height: node.getBoundingClientRect().height,
        }));
        assert.equal(unavailable.bg, 'rgba(0, 0, 0, 0)');
        assert.ok(unavailable.height <= 48, 'availability should remain a short inline notice');
        assert.equal(await section.getByRole('button', { name: 'Barcha naqd', exact: true }).isDisabled(), true);
        assert.equal(await section.getByRole('button', { name: 'Topshirish', exact: true }).isDisabled(), true);
        assert.equal(transferWrites.length, 0);
        receiverAvailable = true;
        await page.reload({ waitUntil: 'networkidle' });
        const controls = [
          section.getByRole('combobox', { name: 'Qabul qiluvchi kassir' }),
          section.getByRole('spinbutton', { name: 'Topshirish summasi' }),
          section.getByRole('button', { name: 'Barcha naqd', exact: true }),
          section.getByRole('button', { name: 'Topshirish', exact: true }),
        ];
        await controls[0].waitFor();
        const boxes = await Promise.all(controls.map(control => control.boundingBox()));
        assert.ok(boxes.every(box => box && Math.abs(box.height - 44) < 1), 'all four controls should be 44px tall');
        assert.ok(Math.abs(boxes[2].y - boxes[3].y) < 1, 'actions align on the same row');
        if (width >= 1000) assert.ok(boxes.every(box => Math.abs(box.y - boxes[0].y) < 1), 'wide form controls align');
        assert.equal((await status.innerText()).trim(), '');

        await page.getByRole('button', { name: 'Barcha naqd', exact: true }).click();
        await page.getByRole('button', { name: 'Topshirish', exact: true }).click();
        assert.equal(transferWrites.length, 0);
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        await page.keyboard.press('Escape');
        assert.equal(await dialog.count(), 0);
        await page.getByRole('button', { name: 'Topshirish', exact: true }).click();
        await dialog.getByRole('button', { name: 'Tasdiqlash', exact: true }).click();
        await page.getByText("Kassir tasdig'i kutilmoqda", { exact: true }).waitFor();
        assert.equal(transferWrites.length, 1);
        assert.equal(transferWrites[0].body.amount, 460000);
        assert.equal(transferWrites[0].body.toShiftId, 's-receiver');
        assert.equal(await page.getByRole('button', { name: 'Barcha naqd', exact: true }).isDisabled(), true);
        if (role === 'CASHIER') {
          await page.getByRole('button', { name: 'Qabul qilish', exact: true }).click();
          assert.equal(transferWrites.length, 1);
          await dialog.getByLabel('Sanalgan naqd summa').fill('50000');
          await dialog.getByRole('button', { name: 'Tasdiqlash', exact: true }).click();
          await page.waitForTimeout(200);
          assert.equal(transferWrites.at(-1).api, '/cash-register/transfers/t-in/accept');
        }
        assert.deepEqual(unexpectedWrites, []);
        assert.deepEqual(errors, []);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        await page.screenshot({ path: out + '/cash-' + role + '-' + width + '.png', fullPage: true });
        results.push({ role, width, result: 'PASS', checks: 'role-specific API, shared handover, confirmation, cancellation, updated balance/history, no overflow/runtime errors' });
        console.log(JSON.stringify(results.at(-1)));
        await context.close();
      }
    }
  } finally { fs.writeFileSync(out + '/cash-results.json', JSON.stringify(results, null, 2)); await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
