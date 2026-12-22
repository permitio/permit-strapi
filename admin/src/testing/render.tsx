import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { App } from '#admin/pages/App';
import { DesignSystemProvider } from '@strapi/design-system';

/** jsdom has no layout, so it lacks the observer that the design system measures with. */
class NoResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', NoResizeObserver);
  vi.spyOn(console, 'error');
});

afterEach(() => {
  cleanup();
  // React reports mistakes such as a lost ref or a missing key here.
  expect(console.error).not.toHaveBeenCalled();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

export const renderApp = () =>
  render(
    <DesignSystemProvider locale="en">
      <App />
    </DesignSystemProvider>,
  );

export const click = async (role: string, name: string | RegExp) => {
  fireEvent.click(await screen.findByRole(role, { name }));
};

export const type = async (label: string | RegExp, value: string) => {
  fireEvent.change(await screen.findByLabelText(label), { target: { value } });
};

/** jsdom never ends an animation, and a closed panel leaves the page when its animation ends. */
export const endAnimation = (element: Element) => {
  const { animationName } = getComputedStyle(element);
  fireEvent(
    element,
    Object.assign(new Event('animationend', { bubbles: true }), { animationName }),
  );
};
