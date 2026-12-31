import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import { memoryProducts } from '../controllers/productController.js';
import { memoryCategories } from '../controllers/categoryController.js';
import { memoryOrders } from '../controllers/orderController.js';
import { getMemoryCustomers } from '../controllers/authController.js';

function escapeRegex(value) {
  return String(value || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clampLimit(val, fallback = 10, max = 25) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(1, Math.floor(num)));
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function isDbConnected() {
  return mongoose.connection.readyState === 1;
}

function getDateCutoff(period = 'all') {
  const now = new Date();
  if (period === 'today') {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  if (period === 'week') {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    start.setUTCDate(start.getUTCDate() - 6);
    return start;
  }
  if (period === 'month') {
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  }
  return null;
}

function sanitizeProduct(p) {
  const catName =
    typeof p.category === 'object' && p.category?.name
      ? p.category.name
      : memoryCategories.find((c) => c._id === p.category)?.name || 'Uncategorized';
  return {
    id: String(p._id || p.id),
    name: p.name,
    slug: p.slug,
    category: catName,
    price: roundMoney(p.price),
    stock: Number(p.stock) || 0,
    isActive: p.isActive !== false,
  };
}

function sanitizeOrder(o, includeCustomer = true) {
  const base = {
    id: String(o._id || o.id),
    orderNumber: o.orderNumber || `ORD-${String(o._id || '').slice(-6).toUpperCase()}`,
    status: o.status,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    subtotal: roundMoney(o.subtotal),
    shippingFee: roundMoney(o.shippingFee),
    tax: roundMoney(o.tax),
    total: roundMoney(o.total),
    itemsCount: Array.isArray(o.items)
      ? o.items.reduce((sum, item) => sum + (Number(item.quantity) || 1), 0)
      : 0,
    items: Array.isArray(o.items)
      ? o.items.map((item) => ({
          name: item.name,
          quantity: Number(item.quantity) || 1,
          price: roundMoney(item.price),
          subtotal: roundMoney(item.subtotal || item.price * item.quantity),
        }))
      : [],
    createdAt: o.createdAt ? new Date(o.createdAt).toISOString() : null,
  };

  if (includeCustomer) {
    base.customer = {
      name: o.user?.name || o.shippingAddress?.name || 'Customer',
      email: o.user?.email || '',
    };
    if (o.shippingAddress) {
      base.shippingCity = [o.shippingAddress.city, o.shippingAddress.state].filter(Boolean).join(', ');
    }
  }
  return base;
}

function isOrderOwnedByUser(order, user) {
  const userId = String(user?._id || user?.id || '');
  const userEmail = String(user?.email || '').toLowerCase();
  const ownerId = String(order.user?._id || order.user?.id || order.user || '');
  const ownerEmail = String(order.user?.email || '').toLowerCase();
  return (userId && ownerId === userId) || (userEmail && ownerEmail && ownerEmail === userEmail);
}

// ============================================================
// TOOL DECLARATIONS (strictly read-only, lowercase JSON Schema)
// ============================================================
const SHARED_TOOL_DECLARATIONS = [
  {
    type: 'function',
    name: 'searchProducts',
    description: 'Search active products in the store catalog by keyword, category slug/name, or maximum price.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional product name or description keyword.' },
        category: { type: 'string', description: 'Optional category name or slug (e.g. electronics).' },
        maxPrice: { type: 'number', description: 'Optional maximum product price in USD.' },
        limit: { type: 'integer', description: 'Max number of products to return (1-20).' },
      },
    },
  },
  {
    type: 'function',
    name: 'checkProductStock',
    description: 'Check current inventory stock for products, or list out-of-stock / low-stock products.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional product name keyword to check stock for.' },
        lowStockOnly: { type: 'boolean', description: 'If true, only return products at or below the threshold.' },
        threshold: { type: 'integer', description: 'Optional stock threshold for low-stock filtering.' },
        limit: { type: 'integer', description: 'Max products to return (1-25).' },
      },
    },
  },
  {
    type: 'function',
    name: 'getMyRecentOrders',
    description: 'Retrieve the currently logged-in user\'s own recent orders.',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          description: 'Optional status filter: pending, confirmed, processing, shipped, delivered, cancelled.',
        },
        limit: { type: 'integer', description: 'Max orders to return (1-20).' },
      },
    },
  },
  {
    type: 'function',
    name: 'getOrderDetails',
    description: 'Retrieve details for a specific order by order number (e.g. ORD-20260901-101) or order ID. Customers can only access their own orders.',
    parameters: {
      type: 'object',
      properties: {
        orderIdOrNumber: { type: 'string', description: 'The order number or order ID to look up.' },
      },
      required: ['orderIdOrNumber'],
    },
  },
];

const ADMIN_ONLY_TOOL_DECLARATIONS = [
  {
    type: 'function',
    name: 'getDashboardStats',
    description: 'Admin only: Get real-time storewide KPIs including total products, active categories, customers, total orders, today\'s orders, pending orders, low stock count, today\'s revenue, and all-time revenue.',
    parameters: {
      type: 'object',
      properties: {},
    },
  },
  {
    type: 'function',
    name: 'getOrdersSummary',
    description: 'Admin only: List and count storewide orders filtered by status and/or date range.',
    parameters: {
      type: 'object',
      properties: {
        status: {
          type: 'string',
          description: 'Optional status filter: all, pending, confirmed, processing, shipped, delivered, cancelled.',
        },
        dateRange: {
          type: 'string',
          description: 'Optional date range: today, week, month, all.',
        },
        limit: { type: 'integer', description: 'Max orders to return (1-25).' },
      },
    },
  },
  {
    type: 'function',
    name: 'getSalesSummary',
    description: 'Admin only: Summarize sales revenue, order count, average order value, status breakdown, and top-selling products for today, this week, this month, or all time.',
    parameters: {
      type: 'object',
      properties: {
        period: {
          type: 'string',
          description: 'Time period: today, week, month, or all.',
        },
      },
    },
  },
  {
    type: 'function',
    name: 'getTopSellingProducts',
    description: 'Admin only: Rank top-selling products by units sold and total revenue.',
    parameters: {
      type: 'object',
      properties: {
        period: {
          type: 'string',
          description: 'Time period: today, week, month, or all.',
        },
        limit: { type: 'integer', description: 'Max products to return (1-20).' },
      },
    },
  },
  {
    type: 'function',
    name: 'findCustomerOrders',
    description: 'Admin only: Find orders belonging to a specific customer by customer name or email.',
    parameters: {
      type: 'object',
      properties: {
        customerQuery: { type: 'string', description: 'Customer name or email address to search for.' },
        limit: { type: 'integer', description: 'Max orders to return (1-20).' },
      },
      required: ['customerQuery'],
    },
  },
  {
    type: 'function',
    name: 'listCustomers',
    description: 'Admin only: List customer accounts with their order counts and total spend.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Optional name or email search term.' },
        limit: { type: 'integer', description: 'Max customers to return (1-25).' },
      },
    },
  },
];

export const TOOL_CATALOG_INFO = {
  shared: SHARED_TOOL_DECLARATIONS.map((t) => ({ name: t.name, description: t.description })),
  adminOnly: ADMIN_ONLY_TOOL_DECLARATIONS.map((t) => ({ name: t.name, description: t.description })),
};

export function getToolsForRole(role) {
  if (role === 'admin') {
    return [...SHARED_TOOL_DECLARATIONS, ...ADMIN_ONLY_TOOL_DECLARATIONS];
  }
  return [...SHARED_TOOL_DECLARATIONS];
}

// ============================================================
// SAFE READ-ONLY DATA HELPERS
// ============================================================
async function fetchOrdersRaw({ user = null, status = null, dateRange = 'all' } = {}) {
  const cutoff = getDateCutoff(dateRange);
  const validStatuses = ['pending', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled'];
  const normalizedStatus = status && validStatuses.includes(String(status).toLowerCase())
    ? String(status).toLowerCase()
    : null;

  if (isDbConnected()) {
    const query = {};
    if (user) {
      query.user = user._id || user.id;
    }
    if (normalizedStatus) query.status = normalizedStatus;
    if (cutoff) query.createdAt = { $gte: cutoff };

    return Order.find(query)
      .populate('user', 'name email role')
      .sort({ createdAt: -1 })
      .lean();
  }

  return memoryOrders
    .filter((o) => {
      if (user && !isOrderOwnedByUser(o, user)) return false;
      if (normalizedStatus && String(o.status).toLowerCase() !== normalizedStatus) return false;
      if (cutoff && new Date(o.createdAt) < cutoff) return false;
      return true;
    })
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

async function fetchActiveProductsRaw() {
  if (isDbConnected()) {
    return Product.find({ isActive: true }).populate('category', 'name slug').lean();
  }
  return memoryProducts.filter((p) => p.isActive !== false);
}

function aggregateTopProducts(orders, limit = 5) {
  const map = new Map();
  for (const order of orders) {
    if (order.status === 'cancelled' || order.paymentStatus === 'failed') continue;
    for (const item of order.items || []) {
      const key = String(item.name || item.product || 'Unknown Product');
      const existing = map.get(key) || { name: key, unitsSold: 0, revenue: 0, orderCount: 0 };
      const qty = Number(item.quantity) || 1;
      const rev = Number(item.subtotal) || (Number(item.price) || 0) * qty;
      existing.unitsSold += qty;
      existing.revenue = roundMoney(existing.revenue + rev);
      existing.orderCount += 1;
      map.set(key, existing);
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue)
    .slice(0, limit);
}

// ============================================================
// SECURE TOOL EXECUTOR (RBAC enforced server-side)
// ============================================================
export async function executeBusinessTool(toolName, rawArgs = {}, { user, config }) {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};
  const isAdmin = user?.role === 'admin';
  const defaultThreshold = Number(config?.lowStockThreshold) || 10;

  try {
    switch (toolName) {
      case 'searchProducts': {
        const limit = clampLimit(args.limit, 10, 20);
        const queryStr = typeof args.query === 'string' ? args.query.trim().slice(0, 100) : '';
        const categoryStr = typeof args.category === 'string' ? args.category.trim().toLowerCase().slice(0, 60) : '';
        const maxPrice = args.maxPrice !== undefined && Number.isFinite(Number(args.maxPrice)) ? Number(args.maxPrice) : null;

        let products = await fetchActiveProductsRaw();
        if (queryStr) {
          const q = queryStr.toLowerCase();
          products = products.filter(
            (p) => p.name?.toLowerCase().includes(q) || p.description?.toLowerCase().includes(q)
          );
        }
        if (categoryStr && categoryStr !== 'all') {
          products = products.filter((p) => {
            const catName = String(p.category?.name || '').toLowerCase();
            const catSlug = String(p.category?.slug || '').toLowerCase();
            return catName.includes(categoryStr) || catSlug.includes(categoryStr);
          });
        }
        if (maxPrice !== null && maxPrice >= 0) {
          products = products.filter((p) => Number(p.price) <= maxPrice);
        }

        const matched = products.slice(0, limit).map(sanitizeProduct);
        return {
          totalMatched: products.length,
          products: matched,
        };
      }

      case 'checkProductStock': {
        const limit = clampLimit(args.limit, 15, 25);
        const queryStr = typeof args.query === 'string' ? args.query.trim().toLowerCase().slice(0, 100) : '';
        const lowStockOnly = Boolean(args.lowStockOnly);
        const threshold =
          args.threshold !== undefined && Number.isFinite(Number(args.threshold))
            ? Math.max(0, Math.min(500, Math.floor(Number(args.threshold))))
            : defaultThreshold;

        let products = await fetchActiveProductsRaw();
        if (queryStr) {
          products = products.filter((p) => p.name?.toLowerCase().includes(queryStr));
        }
        if (lowStockOnly) {
          products = products.filter((p) => (Number(p.stock) || 0) <= threshold);
        }

        products.sort((a, b) => (Number(a.stock) || 0) - (Number(b.stock) || 0));

        return {
          thresholdUsed: threshold,
          totalMatched: products.length,
          outOfStockCount: products.filter((p) => (Number(p.stock) || 0) === 0).length,
          products: products.slice(0, limit).map((p) => ({
            ...sanitizeProduct(p),
            stockStatus:
              (Number(p.stock) || 0) === 0
                ? 'out_of_stock'
                : (Number(p.stock) || 0) <= threshold
                ? 'low_stock'
                : 'in_stock',
          })),
        };
      }

      case 'getMyRecentOrders': {
        const limit = clampLimit(args.limit, 10, 20);
        const orders = await fetchOrdersRaw({ user, status: args.status });
        return {
          totalMatched: orders.length,
          orders: orders.slice(0, limit).map((o) => sanitizeOrder(o, false)),
        };
      }

      case 'getOrderDetails': {
        const lookup = typeof args.orderIdOrNumber === 'string' ? args.orderIdOrNumber.trim().slice(0, 80) : '';
        if (!lookup) {
          return { error: 'orderIdOrNumber is required.' };
        }

        let order = null;
        if (isDbConnected()) {
          const query = mongoose.isValidObjectId(lookup)
            ? { _id: lookup }
            : { orderNumber: new RegExp(`^${escapeRegex(lookup)}$`, 'i') };
          order = await Order.findOne(query).populate('user', 'name email role').lean();
        } else {
          order = memoryOrders.find(
            (o) =>
              o._id === lookup ||
              String(o.orderNumber || '').toLowerCase() === lookup.toLowerCase()
          );
        }

        if (!order) {
          return { found: false, message: `No order found matching "${lookup}".` };
        }

        if (!isAdmin && !isOrderOwnedByUser(order, user)) {
          return {
            found: false,
            error: 'Access denied: Customers may only view their own orders.',
          };
        }

        return { found: true, order: sanitizeOrder(order, isAdmin) };
      }

      // ---- ADMIN-ONLY TOOLS ----
      case 'getDashboardStats': {
        if (!isAdmin) return { error: 'Forbidden: Administrator role required.' };

        const [products, allOrders, todayOrders, categoryCount, customerCount] = await Promise.all([
          fetchActiveProductsRaw(),
          fetchOrdersRaw({ dateRange: 'all' }),
          fetchOrdersRaw({ dateRange: 'today' }),
          isDbConnected() ? Category.countDocuments({ isActive: true }) : memoryCategories.filter((c) => c.isActive !== false).length,
          isDbConnected() ? User.countDocuments({ role: 'customer' }) : getMemoryCustomers().length,
        ]);

        const validOrders = allOrders.filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'failed');
        const validTodayOrders = todayOrders.filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'failed');

        const statusBreakdown = {};
        for (const o of allOrders) {
          statusBreakdown[o.status] = (statusBreakdown[o.status] || 0) + 1;
        }

        return {
          totalProducts: products.length,
          totalCategories: categoryCount,
          totalCustomers: customerCount,
          totalOrders: allOrders.length,
          todayOrders: todayOrders.length,
          pendingOrders: allOrders.filter((o) => o.status === 'pending').length,
          lowStockThreshold: defaultThreshold,
          lowStockProductsCount: products.filter((p) => (Number(p.stock) || 0) <= defaultThreshold).length,
          outOfStockProductsCount: products.filter((p) => (Number(p.stock) || 0) === 0).length,
          todayRevenue: roundMoney(validTodayOrders.reduce((s, o) => s + (Number(o.total) || 0), 0)),
          totalRevenue: roundMoney(validOrders.reduce((s, o) => s + (Number(o.total) || 0), 0)),
          statusBreakdown,
          dataSource: isDbConnected() ? 'mongodb' : 'in_memory',
        };
      }

      case 'getOrdersSummary': {
        if (!isAdmin) return { error: 'Forbidden: Administrator role required.' };

        const limit = clampLimit(args.limit, 10, 25);
        const dateRange = ['today', 'week', 'month', 'all'].includes(args.dateRange) ? args.dateRange : 'all';
        const orders = await fetchOrdersRaw({ status: args.status, dateRange });

        const statusCounts = {};
        for (const o of orders) {
          statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
        }

        return {
          dateRange,
          statusFilter: args.status || 'all',
          totalMatched: orders.length,
          totalValue: roundMoney(
            orders
              .filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'failed')
              .reduce((s, o) => s + (Number(o.total) || 0), 0)
          ),
          statusCounts,
          orders: orders.slice(0, limit).map((o) => sanitizeOrder(o, true)),
        };
      }

      case 'getSalesSummary': {
        if (!isAdmin) return { error: 'Forbidden: Administrator role required.' };

        const period = ['today', 'week', 'month', 'all'].includes(args.period) ? args.period : 'month';
        const orders = await fetchOrdersRaw({ dateRange: period });
        const revenueOrders = orders.filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'failed');
        const totalRevenue = roundMoney(revenueOrders.reduce((s, o) => s + (Number(o.total) || 0), 0));
        const paidRevenue = roundMoney(
          revenueOrders
            .filter((o) => o.paymentStatus === 'paid')
            .reduce((s, o) => s + (Number(o.total) || 0), 0)
        );
        const pendingRevenue = roundMoney(totalRevenue - paidRevenue);

        const byStatus = {};
        for (const o of orders) {
          byStatus[o.status] = (byStatus[o.status] || 0) + 1;
        }

        return {
          period,
          totalOrders: orders.length,
          revenueBearingOrders: revenueOrders.length,
          totalRevenue,
          paidRevenue,
          pendingRevenue,
          averageOrderValue:
            revenueOrders.length > 0 ? roundMoney(totalRevenue / revenueOrders.length) : 0,
          byStatus,
          topSellingProducts: aggregateTopProducts(revenueOrders, 5),
        };
      }

      case 'getTopSellingProducts': {
        if (!isAdmin) return { error: 'Forbidden: Administrator role required.' };

        const period = ['today', 'week', 'month', 'all'].includes(args.period) ? args.period : 'all';
        const limit = clampLimit(args.limit, 5, 20);
        const orders = await fetchOrdersRaw({ dateRange: period });
        return {
          period,
          products: aggregateTopProducts(orders, limit),
        };
      }

      case 'findCustomerOrders': {
        if (!isAdmin) return { error: 'Forbidden: Administrator role required.' };

        const customerQuery =
          typeof args.customerQuery === 'string' ? args.customerQuery.trim().toLowerCase().slice(0, 100) : '';
        if (!customerQuery) {
          return { error: 'customerQuery is required.' };
        }
        const limit = clampLimit(args.limit, 10, 20);

        const allOrders = await fetchOrdersRaw({ dateRange: 'all' });
        const matched = allOrders.filter((o) => {
          const name = String(o.user?.name || '').toLowerCase();
          const email = String(o.user?.email || '').toLowerCase();
          const recipient = String(o.shippingAddress?.name || '').toLowerCase();
          return (
            name.includes(customerQuery) ||
            email.includes(customerQuery) ||
            recipient.includes(customerQuery)
          );
        });

        const totalSpent = roundMoney(
          matched
            .filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'failed')
            .reduce((s, o) => s + (Number(o.total) || 0), 0)
        );

        return {
          customerQuery,
          totalMatched: matched.length,
          totalSpent,
          orders: matched.slice(0, limit).map((o) => sanitizeOrder(o, true)),
        };
      }

      case 'listCustomers': {
        if (!isAdmin) return { error: 'Forbidden: Administrator role required.' };

        const limit = clampLimit(args.limit, 15, 25);
        const queryStr = typeof args.query === 'string' ? args.query.trim().toLowerCase().slice(0, 100) : '';

        let customers = [];
        if (isDbConnected()) {
          const filter = { role: 'customer' };
          if (queryStr) {
            const safe = escapeRegex(queryStr);
            filter.$or = [
              { name: { $regex: safe, $options: 'i' } },
              { email: { $regex: safe, $options: 'i' } },
            ];
          }
          customers = await User.find(filter).select('name email role isActive createdAt').lean();
        } else {
          customers = getMemoryCustomers().filter((u) => {
            if (!queryStr) return true;
            return u.name?.toLowerCase().includes(queryStr) || u.email?.toLowerCase().includes(queryStr);
          });
        }

        const allOrders = await fetchOrdersRaw({ dateRange: 'all' });

        const enriched = customers.slice(0, limit).map((c) => {
          const custOrders = allOrders.filter((o) => isOrderOwnedByUser(o, c));
          const totalSpent = roundMoney(
            custOrders
              .filter((o) => o.status !== 'cancelled' && o.paymentStatus !== 'failed')
              .reduce((s, o) => s + (Number(o.total) || 0), 0)
          );
          return {
            id: String(c._id || c.id),
            name: c.name,
            email: c.email,
            isActive: c.isActive !== false,
            ordersCount: custOrders.length,
            totalSpent,
            lastOrderDate: custOrders[0]?.createdAt ? new Date(custOrders[0].createdAt).toISOString() : null,
          };
        });

        enriched.sort((a, b) => b.totalSpent - a.totalSpent || b.ordersCount - a.ordersCount);

        return {
          totalMatched: customers.length,
          customers: enriched,
        };
      }

      default:
        return { error: `Unknown or unsupported tool: ${toolName}` };
    }
  } catch (err) {
    console.error(`[AI Tool] Error executing ${toolName}:`, err.message);
    return { error: `Unable to execute ${toolName}: ${err.message}` };
  }
}
