import { Component, output } from '@angular/core';

@Component({
  selector: 'app-filter-field',
  template: '<input #field aria-label="Filter products" (input)="update(field.value)">',
})
export class FilterFieldComponent {
  readonly term = output<string>();

  update(value: string) {
    this.term.emit(value.trim());
  }
}
