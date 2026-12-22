// The SDK kit's text and search fields keep the `value` they were last handed, not what is in the box. Any later
// `update` (an error line, `disabled`) then puts that old text back over what was typed, and the search field's Clear
// button and Escape think it is still empty. Make a field with these unless the caller already hands `value` back.

import { mountSearchField, mountTextField, type SearchFieldHandle, type SearchFieldProps, type TextFieldHandle, type TextFieldProps } from '@openchamber/sdk/ui';

export const textField = (root: Element, props: TextFieldProps): TextFieldHandle => {
  const field: TextFieldHandle = mountTextField(root, {
    ...props,
    onChange: (next) => {
      field.update({ value: next });
      props.onChange(next);
    },
  });
  return field;
};

export const searchField = (root: Element, props: SearchFieldProps): SearchFieldHandle => {
  const field: SearchFieldHandle = mountSearchField(root, {
    ...props,
    onChange: (next) => {
      field.update({ value: next });
      props.onChange(next);
    },
  });
  return field;
};
