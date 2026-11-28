import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { FitViewport } from './fit-viewport';

@Component({
  imports: [FitViewport],
  template: `<div appFitViewport class="screen"></div>`,
})
class Host {}

describe('FitViewport', () => {
  it('writes how far down the window the screen starts', async () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await fixture.whenStable();
    const screen = fixture.nativeElement.querySelector('.screen') as HTMLElement;
    expect(screen.style.getPropertyValue('--fit-top')).toMatch(/^\d+px$/);
  });
});
