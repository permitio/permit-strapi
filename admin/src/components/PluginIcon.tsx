import logo from '#admin/assets/logo.png';
import { styled } from 'styled-components';

const Icon = styled.img`
  width: 24px;
  height: 24px;
  border-radius: 2px;
`;
/** Decorative: the menu link next to it has the name. */
const PluginIcon = () => <Icon src={logo} alt="" />;

export { PluginIcon };
