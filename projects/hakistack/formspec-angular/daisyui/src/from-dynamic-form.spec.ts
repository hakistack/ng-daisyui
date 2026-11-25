import { createFormSessionSync } from '@hakistack/formspec';
import { field, step, type FormConfig } from '@hakistack/ng-daisyui';

import { fromDynamicFormConfig } from './from-dynamic-form';

describe('fromDynamicFormConfig', () => {
  it('converts hk-dynamic-form fields (built with field.*) into a working formspec contract', () => {
    const fields = [
      field.text('name', 'Name', { required: true, minLength: 2, placeholder: 'Ada' }),
      field.email('email', 'Email'),
      field.select('role', 'Role', {
        choices: [
          { value: 'admin', label: 'Admin' },
          { value: 'user', label: 'User' },
        ],
      }),
      field.checkbox('isEmployee', 'Employee'),
      field.text('employeeId', 'Employee ID', { showWhen: ['isEmployee', true], requiredWhen: ['isEmployee', true] }),
      field.number('age', 'Age', { min: 18, max: 120 }),
      field.text('secret', 'Secret', { showWhen: () => true }),
    ];
    const { schema, uiSchema, diagnostics } = fromDynamicFormConfig(fields);
    expect(schema.required).toEqual(['name']);
    expect(schema.properties?.['role']).toMatchObject({
      oneOf: [
        { const: 'admin', title: 'Admin' },
        { const: 'user', title: 'User' },
      ],
    });
    expect(schema.properties?.['email']).toMatchObject({ type: 'string', format: 'email' });
    expect(diagnostics.map((d) => d.code)).toContain('UNSUPPORTED_FEATURE');
    expect(diagnostics.some((d) => d.message.includes('Function condition'))).toBe(true);

    const s = createFormSessionSync({ schema, uiSchema }, { data: { name: 'Ada' } });
    expect(s.field('/employeeId')).toMatchObject({ visible: false, required: false });
    s.setValue('/isEmployee', true);
    expect(s.field('/employeeId')).toMatchObject({ visible: true, required: true });
    expect(s.validate().issues.map((i) => i.pointer)).toEqual(['/employeeId']);
    s.setValue('/age', 10);
    expect(s.validate().issues.map((i) => [i.pointer, i.keyword])).toContainEqual(['/age', 'minimum']);
  });

  it('turns steps into a stepper Categorization', () => {
    const config: FormConfig = {
      steps: [step.create('who', 'Who', [field.text('name', 'Name')]), step.create('what', 'What', [field.textarea('notes', 'Notes')])],
    };
    const { uiSchema } = fromDynamicFormConfig(config);
    expect(uiSchema).toMatchObject({
      type: 'Categorization',
      options: { variant: 'stepper' },
      elements: [{ label: 'Who' }, { label: 'What' }],
    });
    expect(JSON.stringify(uiSchema)).toContain('"widget":"textarea"');
  });
});
