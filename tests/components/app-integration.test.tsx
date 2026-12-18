import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { App } from '@/App';
import { normalizeShopConfig } from '@/lib/config';

describe('Task 12: App root integration & SetupRequired accessibility', () => {
  it('renders SetupRequired cleanly when shop.config.js still has placeholder credentials', async () => {
    const cfg = normalizeShopConfig({
      FIREBASE_CONFIG: {
        apiKey: 'AIzaSy-YOUR-API-KEY-HERE',
        authDomain: 'your-project-id.firebaseapp.com',
        projectId: 'your-project-id',
        storageBucket: 'your-project-id.firebasestorage.app',
        messagingSenderId: '123',
        appId: '1:123:web:abc',
      },
      SHOP_NAME: 'Test Shop',
      SHOP_ID: 'test_shop',
    });

    const { container } = render(<App config={cfg} />);
    expect(screen.getByRole('heading', { name: /Setup Required/i })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});
