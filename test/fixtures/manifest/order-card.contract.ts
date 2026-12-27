/** Contract for the sales/order-card composite component. */
export interface OrderCardContract {
  /** Order identifier. */
  orderId: string;
  /** Customer name. */
  customer?: string;
  /** Emitted when the order is opened. */
  onOpen?: (id: string) => void;
}
