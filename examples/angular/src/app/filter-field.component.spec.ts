import { TestBed } from '@angular/core/testing';
import { FilterFieldComponent } from './filter-field.component';

it('trims the search term before emitting', () => {
  const { componentInstance } = TestBed.createComponent(FilterFieldComponent);
  let term = '';
  componentInstance.term.subscribe((value) => { term = value; });
  componentInstance.update(' pears ');
  expect(term).toBe('pears');
});
