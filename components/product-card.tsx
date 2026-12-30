import { AllowanceInfo } from "@/components/allowance-info";
import type { CardAllowance } from "@/lib/magento/catalogue-allowances";
import { ArrowRight, Hash, PackageCheck, PackageX, CircleCheck, ShoppingBasket, ShieldAlert, Truck } from "lucide-react";
import Link from "@/components/store-link";
import type { PurchaseAllowance, StockInfo } from "@/lib/magento/catalogue";
import type { ProductBadgeValues } from "@/lib/product-badges";
import { CatalogueProductBadges, CatalogueStockOverlay } from "./catalogue-badges";
import { ProductImage } from "./product-image";

function money(value: number, currency: string) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(value);
}

export type ProductCardProduct = ProductBadgeValues & {
  uid: string;
  sku: string;
  name: string;
  stock_status: string | null;
  small_image: { url: string; label: string | null } | null;
  price_range: {
    minimum_price: {
      regular_price: { value: number; currency: string };
      final_price: { value: number; currency: string };
    };
  } | null;
  css_purchase_allowance: PurchaseAllowance | null;
  css_stock_info: StockInfo;
};

export function ProductCard({ product, hidePrice, allowance }: { allowance?: CardAllowance; product: ProductCardProduct; hidePrice: boolean }) {
  const price = product.price_range?.minimum_price;
  const AllowanceIcon = allowance?.state === "available" ? CircleCheck :
    allowance?.state === "full" ? ShoppingBasket : ShieldAlert;
  const available = product.css_stock_info.available;
  const stockLabel = product.css_stock_info.stock_status || product.stock_status || (available ? "Available" : "Unavailable");
  const StockIcon = available ? PackageCheck : PackageX;

  return <article className="card product">
    <div className="product-link">
      <div className="product-media">
        <ProductImage src={product.small_image?.url} alt={product.small_image?.label || product.name}/>
        <CatalogueStockOverlay sku={product.sku} initialValues={product}/>
      </div>
      <div className="product-body">
        <div className="product-card-meta">
          <span className={`product-stock ${available ? "available" : "unavailable"}`}>
            <StockIcon size={14} strokeWidth={2.2} aria-hidden="true"/>
            <span>{stockLabel}</span>
          </span>
          <span className="product-sku">
            <Hash size={13} strokeWidth={2} aria-hidden="true"/>
            <span>{product.sku}</span>
          </span>
        </div>

        <h3 className="product-title"><Link prefetch={false} className="catalogue-item-link"
          href={`/product/${encodeURIComponent(product.sku)}`}>{product.name}</Link></h3>
        <CatalogueProductBadges sku={product.sku} initialValues={product}/>

        {!hidePrice && price ? <div className="product-price-row">
          <span className="product-price-label">Your price</span>
          <span className="price">{money(price.final_price.value, price.final_price.currency)}</span>
        </div> : null}

        <div className="product-card-notes">
          {allowance ? <div className={`catalogue-allowance is-${allowance.state}`}>
            <AllowanceIcon size={16} aria-hidden="true"/>
            <span>{allowance.label}</span>
            {allowance.active ? <AllowanceInfo target={{sku:product.sku}} product={product.name}
              scope={allowance.scope} employee={allowance.employee}/> : null}
          </div> : null}
          {product.css_stock_info.delivery_message ? <span className="product-card-note">
            <Truck size={15} strokeWidth={2} aria-hidden="true"/>
            <span>{product.css_stock_info.delivery_message}</span>
          </span> : null}
        </div>

        <span className="product-card-footer">
          <span>View product</span>
          <ArrowRight size={17} strokeWidth={2.2} aria-hidden="true"/>
        </span>
      </div>
    </div>
  </article>;
}
