import { modelVendor, type VendorId } from '../shared/model-vendors';
import { Icon } from './ui';

const logos = import.meta.glob<string>('./assets/model-vendors/*.{svg,png}', {
  query: '?no-inline',
  import: 'default',
  eager: true,
});

export function VendorLogo({ id }: { id: VendorId }) {
  const { logo } = modelVendor(id);
  const src = logos[`./assets/model-vendors/${logo}.svg`] ?? logos[`./assets/model-vendors/${logo}.png`];
  return (
    <span className="model-vendor-logo" aria-hidden="true">
      {src ? <img src={src} alt="" /> : <Icon name="sliders" />}
    </span>
  );
}
