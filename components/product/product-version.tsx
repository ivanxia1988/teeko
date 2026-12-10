import product from '../../package.json';

export function ProductVersion() {
  return <small className="tk-product-version">{`Teeko v${product.version}`}</small>;
}
