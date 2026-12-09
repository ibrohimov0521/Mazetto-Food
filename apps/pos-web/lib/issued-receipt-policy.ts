type ReceiptOrder = {
  paymentStatus?: string | null;
  payments?: readonly { status: string }[] | null;
  receipts?: readonly { documentType?: string | null }[] | null;
};

export function hasIssuedReceiptOrPayment(order: ReceiptOrder): boolean {
  const isSettled = (status?: string | null) =>
    status === "PAID" || status === "SUCCESS" ||
    status === "PARTIALLY_REFUNDED" || status === "REFUNDED";

  return Boolean(
    isSettled(order.paymentStatus) ||
    order.payments?.some(({ status }) => isSettled(status)) ||
    order.receipts?.some(({ documentType }) => !documentType || documentType === "RECEIPT"),
  );
}

export function isReceiptCorrectionAdmin(user: { roles: readonly string[] } | null): boolean {
  return Boolean(user?.roles.some((role) => role === "ADMIN" || role === "SUPER_ADMIN"));
}
