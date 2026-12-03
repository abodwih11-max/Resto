import type { BlockedCustomer, BoardView, OrderDetails, OrderStatus, OrdersBoard } from '@/lib/db/types';
import { callRpc, type RpcClient } from './rpc';

// The restaurant's orders: the board, one order's page, status changes, blocked numbers and the
// auto-cancel window. Every call runs with the signed-in user's session; the database checks the
// permission on the order's branch (orders.read, orders.update_status) or the restaurant
// (customers.block) on every call, so a phone app can call the same functions.

export type BoardQuery = {
  branchId?: string | null;
  view?: BoardView;
  /** number of the last finished order shown (the next page starts below it) */
  before?: number | null;
  /** order number, part of a phone number, or part of a name */
  query?: string | null;
};

export function getOrdersBoard(db: RpcClient, restaurantId: string, q: BoardQuery = {}) {
  return callRpc<OrdersBoard>(db, 'orders_board', {
    p_restaurant: restaurantId,
    p_branch: q.branchId ?? null,
    p_view: q.view ?? 'active',
    p_before: q.before ?? null,
    p_query: q.query ?? null,
  });
}

/** The board's fingerprint: changes when an order arrives, moves or leaves, or orders pause. */
export function getBoardVersion(db: RpcClient, restaurantId: string, branchId: string | null) {
  return callRpc<string>(db, 'orders_board_version', { p_restaurant: restaurantId, p_branch: branchId });
}

export function getOrder(db: RpcClient, orderId: string) {
  return callRpc<OrderDetails>(db, 'order_get', { p_order: orderId });
}

/**
 * Moves an order one step. `expected` is the status the person saw: when someone else moved the
 * order first, the database refuses (STALE_STATUS) instead of acting twice.
 */
export function changeOrderStatus(db: RpcClient, orderId: string, expected: OrderStatus, to: OrderStatus, reason?: string) {
  return callRpc<{ order_id: string; status: OrderStatus }>(db, 'set_order_status', {
    p_order_id: orderId,
    p_expected: expected,
    p_to: to,
    p_reason: reason ?? null,
  });
}

export function blockCustomer(db: RpcClient, restaurantId: string, phone: string, reason: string | null) {
  return callRpc<null>(db, 'customers_block', { p_restaurant: restaurantId, p_phone: phone, p_reason: reason });
}

export function unblockCustomer(db: RpcClient, restaurantId: string, phone: string) {
  return callRpc<null>(db, 'customers_unblock', { p_restaurant: restaurantId, p_phone: phone });
}

export function listBlockedCustomers(db: RpcClient, restaurantId: string) {
  return callRpc<BlockedCustomer[]>(db, 'customers_list_blocked', { p_restaurant: restaurantId });
}

export function setAutoCancel(db: RpcClient, branchId: string, minutes: number) {
  return callRpc<null>(db, 'branch_set_auto_cancel', { p_branch: branchId, p_minutes: minutes });
}
