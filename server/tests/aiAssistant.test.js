import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getToolsForRole,
  executeBusinessTool,
} from '../src/services/aiToolsService.js';
import {
  buildSystemInstruction,
  detectModuleFromPath,
  getAIConfig,
  getProviderKeyStatus,
} from '../src/services/aiConfigService.js';

const adminUser = {
  _id: 'user_admin_001',
  name: 'Admin User',
  email: 'admin@gmail.com',
  role: 'admin',
};

const customerUser = {
  _id: 'user_customer_001',
  name: 'Demo Customer',
  email: 'customer@gmail.com',
  role: 'customer',
};

const otherCustomerUser = {
  _id: 'user_customer_999',
  name: 'Other Buyer',
  email: 'other@example.com',
  role: 'customer',
};

test('AI RBAC: customer only receives shared read-only tools', () => {
  const customerTools = getToolsForRole('customer').map((t) => t.name);
  const adminTools = getToolsForRole('admin').map((t) => t.name);

  assert.ok(customerTools.includes('searchProducts'));
  assert.ok(customerTools.includes('getMyRecentOrders'));
  assert.ok(!customerTools.includes('getDashboardStats'));
  assert.ok(!customerTools.includes('listCustomers'));
  assert.ok(!customerTools.includes('getSalesSummary'));
  assert.ok(!customerTools.includes('findCustomerOrders'));

  assert.ok(adminTools.includes('getDashboardStats'));
  assert.ok(adminTools.includes('listCustomers'));
  assert.ok(adminTools.includes('getSalesSummary'));
});

test('AI RBAC: customer cannot execute admin-only tools directly', async () => {
  const config = await getAIConfig();

  const statsRes = await executeBusinessTool('getDashboardStats', {}, { user: customerUser, config });
  assert.ok(statsRes.error?.includes('Forbidden'));

  const custRes = await executeBusinessTool('listCustomers', {}, { user: customerUser, config });
  assert.ok(custRes.error?.includes('Forbidden'));

  const salesRes = await executeBusinessTool('getSalesSummary', { period: 'month' }, { user: customerUser, config });
  assert.ok(salesRes.error?.includes('Forbidden'));
});

test('AI RBAC: customer cannot read another customer order via getOrderDetails', async () => {
  const config = await getAIConfig();

  const denied = await executeBusinessTool(
    'getOrderDetails',
    { orderIdOrNumber: 'ORD-20260901-101' },
    { user: otherCustomerUser, config }
  );
  assert.equal(denied.found, false);
  assert.ok(denied.error?.includes('Access denied'));

  const allowed = await executeBusinessTool(
    'getOrderDetails',
    { orderIdOrNumber: 'ORD-20260901-101' },
    { user: customerUser, config }
  );
  assert.equal(allowed.found, true);
  assert.equal(allowed.order.orderNumber, 'ORD-20260901-101');
});

test('AI Tools: admin dashboard stats, sales summary, and product search return real store data', async () => {
  const config = await getAIConfig();

  const products = await executeBusinessTool('searchProducts', { query: 'headphones' }, { user: customerUser, config });
  assert.ok(products.totalMatched >= 1);
  assert.ok(products.products[0].name.toLowerCase().includes('headphones'));

  const stats = await executeBusinessTool('getDashboardStats', {}, { user: adminUser, config });
  assert.equal(typeof stats.totalProducts, 'number');
  assert.equal(typeof stats.totalOrders, 'number');
  assert.equal(typeof stats.totalRevenue, 'number');

  const sales = await executeBusinessTool('getSalesSummary', { period: 'all' }, { user: adminUser, config });
  assert.ok(Array.isArray(sales.topSellingProducts));
  assert.ok(sales.totalOrders >= 1);

  const custOrders = await executeBusinessTool(
    'findCustomerOrders',
    { customerQuery: 'Demo Customer' },
    { user: adminUser, config }
  );
  assert.ok(custOrders.totalMatched >= 1);
});

test('AI Config & Prompts: context detection, prompt composition, and boolean-only key status', async () => {
  assert.equal(detectModuleFromPath('/orders', ''), 'orders');
  assert.equal(detectModuleFromPath('/products', ''), 'products');
  assert.equal(detectModuleFromPath('/dashboard', 'Show pending orders'), 'orders');
  assert.equal(detectModuleFromPath('/dashboard', 'Which products are running low on stock?'), 'products');
  assert.equal(detectModuleFromPath('/orders', "What is today's revenue?"), 'dashboard');

  const config = await getAIConfig();
  const instruction = buildSystemInstruction({
    config,
    user: customerUser,
    pageContext: { pathname: '/orders' },
    activeModule: 'orders',
  });
  assert.ok(instruction.includes('CUSTOMER'));
  assert.ok(instruction.includes('/orders'));
  assert.ok(instruction.includes('read-only'));

  const status = getProviderKeyStatus();
  assert.deepEqual(Object.keys(status).sort(), ['geminiConfigured', 'openaiConfigured']);
  assert.equal(typeof status.geminiConfigured, 'boolean');
  assert.equal(typeof status.openaiConfigured, 'boolean');
});
