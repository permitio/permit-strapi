import { Box, Flex, Switch, Typography } from '@strapi/design-system';
import { useId } from 'react';

interface LabeledSwitchProps {
  label: string;
  description: React.ReactNode;
  onLabel: string;
  offLabel: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** A switch with its name and explanation on the left, and its state in words next to it. */
export const LabeledSwitch = ({
  label,
  description,
  onLabel,
  offLabel,
  checked,
  onChange,
}: LabeledSwitchProps) => {
  const id = useId();
  // Room for the longer label, so that switches below each other line up.
  const stateWidth = `${5.2 + 0.75 * Math.max(onLabel.length, offLabel.length)}rem`;
  return (
    <Flex justifyContent="space-between" gap={6} wrap="wrap" width="100%">
      <Flex direction="column" alignItems="flex-start" gap={1} flex="1 1 18rem">
        <Typography tag="label" htmlFor={id} fontWeight="bold" textColor="neutral800">
          {label}
        </Typography>
        <Typography id={`${id}-description`} variant="pi" textColor="neutral600">
          {description}
        </Typography>
      </Flex>
      <Box width={stateWidth} shrink={0}>
        <Switch
          id={id}
          aria-describedby={`${id}-description`}
          checked={checked}
          onCheckedChange={onChange}
          onLabel={onLabel}
          offLabel={offLabel}
          visibleLabels
        />
      </Box>
    </Flex>
  );
};
