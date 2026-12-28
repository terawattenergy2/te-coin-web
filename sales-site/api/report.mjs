const upstream = 'https://te-coin-web.vercel.app';
const reportRoutes = new Map([
  ['seller-groups', ['GET', '/seller-groups']],
  ['confirm-sellers', ['POST', '/seller-groups']],
  ['customer-groups', ['GET', '/customer-groups']],
  ['confirm-customers', ['POST', '/customer-groups']],
  ['commission-quotes', ['GET', '/commission-quotes']],
  ['commission-decisions', ['GET', '/commission-decisions']],
  ['save-commission-decision', ['POST', '/commission-decisions']],
  ['commission-products', ['GET', '/commission-products']],
  ['save-commission-product', ['POST', '/commission-products']],
  ['commission-rules', ['GET', '/commission-rules']],
  ['save-commission-rules', ['POST', '/commission-rules']],
  ['profit-catalog-source', ['GET', '/profit-catalog-source']],
  ['save-profit-catalog-source', ['POST', '/profit-catalog-source']],
  ['profit-catalog', ['GET', '/profit-catalog']],
  ['save-profit-catalog', ['POST', '/profit-catalog']],
  ['expense-groups', ['GET', '/expense-groups']],
  ['save-expense-groups', ['POST', '/expense-groups']],
  ['payroll-access', ['GET', '/payroll-access']],
  ['save-payroll-access', ['POST', '/payroll-access']],
  ['payroll-details', ['POST', '/payroll-details']],
  ['profit-expenses', ['GET', '/profit-expenses']],
  ['profit-inputs', ['GET', '/profit-inputs']],
  ['save-profit-inputs', ['POST', '/profit-inputs']],
  ['sale-success', ['GET', '/sale-success']],
  ['product-groups', ['GET', '/product-groups']],
  ['save-product-group', ['POST', '/product-groups']],
  ['audit', ['GET', '/product-audit']],
  ['report', ['GET', '']],
  ['invoice-payment-history', ['GET', '/invoice-payment-history']],
  ['invoice-reconciliation', ['GET', '/invoice-reconciliation']],
  ['save-invoice-reconciliation', ['POST', '/invoice-reconciliation']],
  ['refresh', ['POST', '/refresh']],
  ['receipt-items', ['GET', '/receipt-items']],
  ['deposit', ['GET', '/deposit']],
  ['status', ['GET', '/refresh']],
]);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const url = new URL(req.url, 'https://localhost');
  const route = url.searchParams.get('route');
  const target = reportRoutes.get(route);
  const authorization = req.headers.authorization;
  if (!target || req.method !== target[0]) return res.status(405).json({message: 'เส้นทางนี้ไม่รองรับ'});
  if (!authorization?.startsWith('Bearer ')) return res.status(401).json({message: 'กรุณาเข้าสู่ระบบ'});
  if (req.headers.origin && req.headers.origin !== 'https://' + req.headers.host) {
    return res.status(403).json({message: 'ต้นทางไม่ได้รับอนุญาต'});
  }
  const source = new URL('/integration/flowaccount/sales-review' + target[1], upstream);
  if (['report', 'refresh'].includes(route) && ['invoices','completed'].includes(url.searchParams.get('source'))) {
    source.searchParams.set('source', url.searchParams.get('source'));
  }
  if (route === 'invoice-payment-history') {
    const number = String(url.searchParams.get('id') ?? '').trim().toUpperCase();
    if (!/^INV\d{4,20}$/.test(number)) return res.status(400).json({message:'กรุณาระบุเลขใบกำกับภาษี INV'});
    source.searchParams.set('number', number);
  }
  if (route === 'profit-inputs' || route === 'save-profit-inputs') {
    const month = url.searchParams.get('id') ?? '';
    if (month < "2026-01" || !/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) return res.status(400).json({message: 'เดือนที่เลือกไม่ถูกต้อง'});
    source.searchParams.set('month', month);
  }
  if (route === 'sale-success' && url.searchParams.get('refresh') === '1') source.searchParams.set('refresh', '1');
  if (route === 'commission-quotes') {
    source.searchParams.set('source', url.searchParams.get('source') === 'invoices' ? 'invoices' : 'receipts');
    const models = url.searchParams.getAll('model');
    if (models.length > 2 || models.some(model => model.length > 300)) return res.status(400).json({message:'ชื่อสินค้าไม่ถูกต้อง'});
    for (const model of models) source.searchParams.append('model', model);
  }
  if (['deposit', 'receipt-items', 'commission-quotes'].includes(route)) {
    const id = url.searchParams.get('id');
    if (!/^\d{1,20}$/.test(id ?? '')) return res.status(400).json({message: 'รหัสใบเสร็จไม่ถูกต้อง'});
    source.searchParams.set('id', id);
  }
  try {
    const headers = {Authorization: authorization};
    let body;
    if (route === 'save-invoice-reconciliation' || route === 'save-payroll-access' || route === 'payroll-details' || route === 'confirm-sellers' || route === 'confirm-customers' || route === 'save-product-group' || route === 'save-profit-inputs' || route === 'save-expense-groups' || route === 'save-profit-catalog' || route === 'save-profit-catalog-source' || route === 'save-commission-rules' || route === 'save-commission-decision' || route === 'save-commission-product') {
      headers['Content-Type'] = 'application/json';
      body = typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {});
      if (body.length > (route === 'save-profit-inputs' ? 1800000 : route === 'save-profit-catalog' ? 1500000 : ['payroll-details', 'save-profit-catalog-source', 'save-expense-groups'].includes(route) ? 150000 : 24000)) return res.status(413).json({message: 'ข้อมูลมีขนาดเกินกำหนด'});
    }
    const response = await fetch(source, {method: req.method, headers, body,
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(280000)});
    res.statusCode = response.status;
    res.setHeader('Content-Type', response.headers.get('content-type') || 'application/json');
    const policy = response.headers.get('content-security-policy');
    if (policy) res.setHeader('Content-Security-Policy', policy);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Keep the JSON/HTML stream private and allow large reports through the proxy.
    for await (const chunk of response.body) {
      if (!res.write(chunk)) await new Promise(resolve => res.once('drain', resolve));
    }
    res.end();
  } catch {
    if (res.headersSent) return res.destroy();
    return res.status(502).json({message: 'ติดต่อเซิร์ฟเวอร์รายงานไม่สำเร็จ'});
  }
}
