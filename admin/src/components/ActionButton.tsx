import { Button, type ButtonProps } from '@strapi/design-system';
import { keyframes, styled } from 'styled-components';
import { forwardRef } from 'react';
import { Loader } from '@strapi/icons';

const turn = keyframes`
  to {
    transform: rotate(1turn);
  }
`;

const Spinner = styled(Loader)`
  @media (prefers-reduced-motion: no-preference) {
    animation: ${turn} 2s linear infinite;
  }
`;

interface ActionButtonProps extends Omit<ButtonProps, 'loading' | 'disabled'> {
  isPending: boolean;
  isDisabled?: boolean;
}

/**
 * A button for something that takes time. It ignores clicks while it waits.
 *
 * It keeps the keyboard focus. The design system's `loading` and `disabled` use the native
 * attribute, which drops the focus.
 */
export const ActionButton = forwardRef<HTMLButtonElement, ActionButtonProps>(
  ({ isPending, isDisabled = false, startIcon, onClick, ...props }, ref) => {
    const isOff = isPending || isDisabled;
    return (
      <Button
        {...props}
        ref={ref}
        aria-disabled={isOff}
        startIcon={isPending ? <Spinner /> : startIcon}
        onClick={(event) => {
          if (isOff) event.preventDefault();
          else onClick?.(event);
        }}
      />
    );
  },
);
ActionButton.displayName = 'ActionButton';
