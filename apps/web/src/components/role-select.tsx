import type { Role } from '@tenantforge/shared';
import type { ComponentProps } from 'react';
import { ROLE_LABELS } from '@/lib/labels';
import { NativeSelect, NativeSelectOption } from './ui/native-select';

type RoleSelectProps = ComponentProps<typeof NativeSelect> & { roles: Role[] };

export function RoleSelect({ roles, ...props }: RoleSelectProps) {
  return (
    <NativeSelect {...props}>
      {roles.map((role) => (
        <NativeSelectOption key={role} value={role}>
          {ROLE_LABELS[role]}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}
