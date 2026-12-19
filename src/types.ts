export interface Settings {
  barName: string;
  taxRate: number;
  currency: string;
}

export interface Tap {
  id: string;
  tapNumber: number;
  name: string;
  brewery: string;
  style: string;
  abv: number;
  costPerLiter: number;
  pricePerPint: number;
  currentLiters: number;
  capacityLiters: number;
  supplierId: string;
  /** GST: HSN/SAC code for this item (optional — falls back to the business default). */
  hsnCode?: string;
  /** GST: applicable GST rate in percent (optional — falls back to the business default). */
  gstRate?: number;
}

export interface Supplier {
  id: string;
  name: string;
  contact: string;
  phone: string;
  email: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  tabLimit: number;
  currentBalance: number;
  totalSpent: number;
  /** GST billing details (optional — blank for walk-in / unregistered customers). */
  customerType?: 'B2C' | 'B2B' | 'EXPORT' | 'SEZ' | 'GOVT';
  gstin?: string;
  legalName?: string;
  billingAddress?: string;
  stateName?: string;
  stateCode?: string;
  /** Written when the customer agreed that their name/phone/email is saved (older customers have none). */
  consent?: ConsentRecord;
}

/** When the customer agreed to the data being saved, and which staff member wrote it down. */
export interface ConsentRecord {
  at: string;
  by: string;
}

/** Who a customer can contact about their data (shown on the privacy notice). */
export interface PrivacyContact {
  name: string;
  email: string;
  phone: string;
}

export interface Purchase {
  id: string;
  supplierId: string;
  beerId: string;
  kegQty: number;
  litersAdded: number;
  costPerLiter: number;
  totalCost: number;
  date: string;
  status: string;
}

export interface InvoiceItem {
  beerId: string;
  beerName: string;
  qty: number;
  unitPrice: number;
  litersTotal: number;
  costTotal: number;
  total: number;
  /** Cocktail line only: the recipe this line was sold from. */
  recipeId?: string;
  /** Cocktail line only: litres of each ingredient that ONE drink uses (stock is cut from these). */
  recipeIngredients?: { tapId: string; liters: number }[];
  /** Happy Hour only: the normal rate, and the offer that lowered it. Absent when no offer applied. */
  originalUnitPrice?: number;
  happyHourName?: string;
  /** Liquor line only (a peg or a bottle from the Excise brand list). */
  exciseBrandId?: string;
  /** Liquor line only: ml of the peg, 0 for a whole bottle. */
  pegMl?: number;
  /** Liquor line only: ml of the whole bottle of this brand. */
  brandSizeMl?: number;
}

export interface Invoice {
  id: string;
  invoiceNo: string;
  customerId: string;
  customerName: string;
  items: InvoiceItem[];
  subtotal: number;
  tax: number;
  total: number;
  paidAmount: number;
  balanceDue: number;
  paymentMethod: string;
  status: 'Paid' | 'Unpaid' | 'Partial';
  timestamp: string;
  /** GST breakdown, present only when GST billing was on for this sale. */
  gst?: InvoiceGst;
  /** Discount given on this bill (rupees, taken off before tax). Item totals already include it. */
  discount?: number;
  discountReason?: string;
  discountBy?: string;
  /** Optional service charge added to this bill (rupees, before tax). It is already included in `subtotal`. */
  serviceCharge?: number;
  /** The percent that was used to work out the service charge. */
  serviceChargePct?: number;
  /** Present only on a free-drink (complimentary) bill. */
  complimentary?: ComplimentaryInfo;
  /** Present only on a bill that has liquor: what was (or must be) written to Excise. */
  excise?: ExciseBlock;
}

/** What a liquor bill does in Excise: the bottles to record, and the open-bottle ml before and after. */
export interface ExciseBlock {
  /** The phone that made the bill (only that phone sends it to Excise). */
  device: string;
  /** Excise date (YYYY-MM-DD) of the sale. */
  date: string;
  rows: { brand_id: string; bottles: number }[];
  brands: { brandId: string; name: string; openBefore: number; openAfter: number }[];
  /** pending = waiting to be sent, sending = being sent now, saved = in Excise, unsure = app closed while sending. */
  state: 'pending' | 'sending' | 'saved' | 'unsure';
  rowIds?: string[];
  error?: string;
}

/** Details of a free-drink bill: why, who gave it, what the items would have sold for and what they cost. */
export interface ComplimentaryInfo {
  reason: string;
  guest?: string;
  by: string;
  /** True when the owner gave it (the staff limits do not apply to the owner). */
  byOwner: boolean;
  value: number;
  cost: number;
}

/** One item removed from a table after the kitchen order was sent, with the reason and who removed it. */
export interface ItemCancel {
  id: string;
  at: string;
  table: string;
  item: string;
  qty: number;
  /** Selling value of what was removed (rupees). */
  value: number;
  reason: string;
  by: string;
}

/** The owner's rules for free drinks given by staff. */
export interface CompSettings {
  staffAllowed: boolean;
  /** Most a staff member can give in one bill (selling value, rupees). 0 = no limit. */
  staffMaxPerBill: number;
  /** Most that staff can give in one day (selling value, rupees). 0 = no limit. */
  staffDailyCap: number;
}

export interface InvoiceGstLine {
  beerId: string;
  beerName: string;
  hsnSac: string;
  qty: number;
  unitPrice: number;
  taxableValue: number;
  gstRate: number;
  gstRateConfigured: boolean;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  lineTotal: number;
}

export interface InvoiceGst {
  supplyType: 'B2B' | 'B2C' | 'EXPORT' | 'SEZ' | 'GOVT';
  isInterstate: boolean;
  placeOfSupply: string;
  sellerGstin: string;
  buyerGstin: string;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  taxTotal: number;
  grandTotal: number;
  lines: InvoiceGstLine[];
  einvoiceRequired: boolean;
  /** Plain-language reason shown on the invoice when no e-Invoice is needed. */
  einvoiceReason?: string;
  buyerName?: string;
  buyerAddress?: string;
  buyerStateCode?: string;
  sellerLegalName?: string;
  sellerAddress?: string;
  sellerStateCode?: string;
}

export interface Payment {
  id: string;
  receiptNo: string;
  customerId: string;
  customerName: string;
  amount: number;
  paymentMethod: string;
  notes: string;
  timestamp: string;
}

export interface Expense {
  id: string;
  title: string;
  category: string;
  amount: number;
  paymentMethod: string;
  date: string;
}

export interface CartItem {
  beerId: string;
  beerName: string;
  qty: number;
  unitPrice: number;
  litersTotal: number;
  costTotal: number;
  total: number;
  /** Cocktail line only: the recipe this line was sold from. */
  recipeId?: string;
  /** Cocktail line only: litres of each ingredient that ONE drink uses (stock is cut from these). */
  recipeIngredients?: { tapId: string; liters: number }[];
  /** Happy Hour only: the normal rate, and the offer that lowered it. Absent when no offer applied. */
  originalUnitPrice?: number;
  happyHourName?: string;
  /** Liquor line only (a peg or a bottle from the Excise brand list). */
  exciseBrandId?: string;
  /** Liquor line only: ml of the peg, 0 for a whole bottle. */
  pegMl?: number;
  /** Liquor line only: ml of the whole bottle of this brand. */
  brandSizeMl?: number;
}

export interface KotItem {
  beerId: string;
  beerName: string;
  qty: number;
  unitPrice: number;
  cancelled?: boolean;
  /** Happy Hour only: the normal rate, and the offer that lowered it. Absent when no offer applied. */
  originalUnitPrice?: number;
  happyHourName?: string;
  /** Liquor line only (a peg or a bottle from the Excise brand list). */
  exciseBrandId?: string;
  /** Liquor line only: ml of the peg, 0 for a whole bottle. */
  pegMl?: number;
  /** Liquor line only: ml of the whole bottle of this brand. */
  brandSizeMl?: number;
  /** Liquor line only: what one peg or bottle costs you (rupees), for profit. */
  unitCost?: number;
}

export interface DiningTable {
  id: string;
  user_id: string;
  name: string;
  seats: number;
  status: 'Free' | 'Occupied' | 'Bill Pending';
  sort_order: number;
  created_at: string;
}

export interface TableOrder {
  id: string;
  user_id: string;
  table_id: string;
  items: KotItem[];
  status: 'Open' | 'Billed' | 'Cancelled';
  invoice_id?: string | null;
  created_at: string;
  opened_at: string;
  billed_at?: string | null;
}

export interface KotRecord {
  id: string;
  user_id: string;
  order_id: string;
  table_id: string;
  kot_no: number;
  type: 'New' | 'Add' | 'Cancel';
  items: KotItem[];
  note: string;
  created_at: string;
}

/** One ingredient of a cocktail: an item from Stock and how many ml of it goes into ONE drink. */
export interface RecipeIngredient {
  tapId: string;
  ml: number;
}

export interface Recipe {
  id: string;
  name: string;
  /** Selling price of one drink (rupees). */
  price: number;
  /** Optional group such as "Classic", "Shots", "Mocktail". */
  category?: string;
  ingredients: RecipeIngredient[];
  /** Inactive recipes stay saved but are hidden from the billing screen. */
  active: boolean;
  createdAt: string;
}

/** Something sold by the piece (food, snack, soft drink, cigarette, jug, bucket). Kegs are sold in pints; these are not. */
export interface MenuItem {
  id: string;
  name: string;
  /** Selling price of one piece (rupees). */
  price: number;
  /** What one piece costs you (rupees), used for profit. */
  cost: number;
  category: string;
  /** What a piece is called on screen: plate, piece, bottle, jug... */
  unit: string;
  /** True when the app should count stock in pieces. */
  trackStock: boolean;
  stock: number;
  /** Warn when stock is this many pieces or fewer. */
  lowStockAt: number;
  /** GST: HSN/SAC code (optional, falls back to the business default). */
  hsnCode?: string;
  /** GST: rate in percent (optional, falls back to the business default). Liquor-like items can be 0. */
  gstRate?: number;
  /** Inactive items stay saved but are hidden from billing. */
  active: boolean;
  createdAt: string;
}

/** A Happy Hour offer: these days, between these times, this discount on these items. */
export interface HappyHourRule {
  id: string;
  name: string;
  /** 0 = Sunday ... 6 = Saturday */
  days: number[];
  /** 24-hour "HH:MM". If end is earlier than start the offer runs past midnight. */
  start: string;
  end: string;
  /** percent = % off, flat = rupees off each, fixed = every item costs this much. */
  discountType: 'percent' | 'flat' | 'fixed';
  value: number;
  appliesTo: 'all' | 'beers' | 'cocktails' | 'menu' | 'liquor' | 'items';
  /** Used only when appliesTo is 'items': keg ids, cocktail recipe ids and/or menu item ids. */
  itemIds: string[];
  active: boolean;
  createdAt: string;
}

export interface AppData {
  settings: Settings;
  taps: Tap[];
  suppliers: Supplier[];
  customers: Customer[];
  purchases: Purchase[];
  invoices: Invoice[];
  payments: Payment[];
  expenses: Expense[];
  /** Cocktail recipes (optional so older saved data and backups still load). */
  recipes?: Recipe[];
  /** Happy Hour offers (optional so older saved data and backups still load). */
  happyHours?: HappyHourRule[];
  /** Rules for free drinks given by staff (optional so older saved data and backups still load). */
  compSettings?: CompSettings;
  /** Items removed after the kitchen order was sent (optional so older saved data and backups still load). */
  itemCancels?: ItemCancel[];
  /** Contact shown on the privacy notice (optional so older saved data and backups still load). */
  privacyContact?: PrivacyContact;
  /** Food, snacks and other pieces sold by the unit (optional so older saved data and backups still load). */
  menuItems?: MenuItem[];
}

export type ViewId =
  | 'dashboard' | 'pos' | 'billing' | 'customers' | 'expenses'
  | 'inventory' | 'suppliers' | 'payments' | 'profitloss'
  | 'reports' | 'backup' | 'owner' | 'insights' | 'settings' | 'staff' | 'gst' | 'tableskot' | 'excise' | 'bank' | 'export' | 'activity' | 'returns' | 'stockaudit' | 'cocktails' | 'happyhour' | 'complimentary' | 'cancels' | 'privacy' | 'menu' | 'liquorlink';

export type ModalId =
  | 'purchase' | 'supplier' | 'payment' | 'customer' | 'beer'
  | 'expense' | 'invoiceView';
