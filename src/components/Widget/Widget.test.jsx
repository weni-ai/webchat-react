import { render, screen, act } from '@testing-library/react';
import Widget from './Widget';
import WeniWebchatService from '@weni/webchat-service';

function latestService() {
  return globalThis.__webchatServiceLatest;
}

const mockStarters = {
  questions: [],
  isCompactVisible: false,
  isHiding: false,
  isLoading: false,
  hasShownCompactStarters: false,
  handleCompactStarterClick: jest.fn(),
  clearStarters: jest.fn(),
  isOptInBalloonVisible: false,
  couponPercent: null,
  handleWhatsappOffersClick: jest.fn(),
  dismissWhatsappOffersBalloon: jest.fn(),
  isBackInStockNotify: false,
  source: null,
};

const mockVisit = { identity: null };

jest.mock('@/contexts/ConversationStartersContext', () => {
  const { useBackInStockMeasurement } = jest.requireActual(
    '@/hooks/useBackInStockMeasurement',
  );
  return {
    ConversationStartersProvider: ({ children }) => {
      const measurement = useBackInStockMeasurement();
      if (mockVisit.identity) measurement.startVisit(mockVisit.identity);
      return children;
    },
    useConversationStarters: () => mockStarters,
  };
});

const baseConfig = {
  socketUrl: 'wss://example.test',
  channelUuid: '00000000-0000-0000-0000-000000000000',
  host: 'https://example.test',
};

describe('Widget', () => {
  beforeEach(() => {
    mockStarters.isBackInStockNotify = false;
    mockStarters.isOptInBalloonVisible = false;
    mockStarters.questions = [];
    mockStarters.isCompactVisible = false;
    mockStarters.isHiding = false;
    mockStarters.source = null;
    mockVisit.identity = null;
    WeniWebchatService.connectCalls = 0;
    WeniWebchatService.sendCalls = 0;
    WeniWebchatService.simulatedCalls = 0;
    globalThis.__webchatServiceLatest = undefined;
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the widget container', () => {
    render(<Widget config={baseConfig} />);
    const widget = screen.getByRole('complementary', { hidden: true });
    expect(widget).toHaveClass('weni-widget');
  });

  it('applies weni-widget--bottom-right class by default', () => {
    render(<Widget config={baseConfig} />);
    const widget = screen.getByRole('complementary', { hidden: true });
    expect(widget).toHaveClass('weni-widget--bottom-right');
  });

  it('applies weni-widget--bottom-right class when position is bottom-right', () => {
    render(<Widget config={{ ...baseConfig, position: 'bottom-right' }} />);
    const widget = screen.getByRole('complementary', { hidden: true });
    expect(widget).toHaveClass('weni-widget--bottom-right');
    expect(widget).not.toHaveClass('weni-widget--bottom-left');
  });

  it('applies weni-widget--bottom-left class when position is bottom-left', () => {
    render(<Widget config={{ ...baseConfig, position: 'bottom-left' }} />);
    const widget = screen.getByRole('complementary', { hidden: true });
    expect(widget).toHaveClass('weni-widget--bottom-left');
    expect(widget).not.toHaveClass('weni-widget--bottom-right');
  });

  it('stays hidden and does not connect when the assistant is disabled', () => {
    jest.useFakeTimers();
    render(
      <Widget
        config={{
          host: 'https://example.test',
          shoppingAssistantDisabled: true,
          initPayload: 'hello',
          tooltipMessage: 'Need help?',
          startFullScreen: true,
        }}
      />,
    );

    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
    const service = latestService();
    expect(service.config.socketUrl).toBe(
      'wss://shopping-assistant-disabled.invalid',
    );
    expect(service.config.channelUuid).toBe('shopping-assistant-disabled');
    expect(service.config.connectOn).toBe('manual');

    act(() => {
      jest.advanceTimersByTime(1000);
    });

    expect(service.constructor.connectCalls || 0).toBe(0);
    expect(service.constructor.sendCalls || 0).toBe(0);
    expect(service.constructor.simulatedCalls || 0).toBe(0);
    jest.useRealTimers();
  });

  it('shows the back-in-stock bubble when sampled out of render and notify is on', async () => {
    jest
      .spyOn(WeniWebchatService.prototype, 'init')
      .mockResolvedValue({ shouldRender: false });

    mockStarters.isBackInStockNotify = true;
    mockStarters.questions = ['Notify me when back in stock'];
    mockStarters.isCompactVisible = true;

    render(
      <Widget
        config={{
          ...baseConfig,
          unavailableProductNotify: true,
          renderPercentage: 0,
        }}
      />,
    );

    await act(async () => {});

    expect(
      screen.getByText('Notify me when back in stock'),
    ).toBeInTheDocument();
    expect(document.querySelector('.weni-launcher')).toBeInTheDocument();
  });

  it('stays hidden when sampled out and notify is off even with an offer flag', async () => {
    jest
      .spyOn(WeniWebchatService.prototype, 'init')
      .mockResolvedValue({ shouldRender: false });

    mockStarters.isBackInStockNotify = true;
    mockStarters.questions = ['Notify me when back in stock'];
    mockStarters.isCompactVisible = true;

    render(
      <Widget
        config={{
          ...baseConfig,
          unavailableProductNotify: false,
          renderPercentage: 0,
        }}
      />,
    );

    await act(async () => {});

    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('stays hidden when sampled out with notify on but no offer', async () => {
    jest
      .spyOn(WeniWebchatService.prototype, 'init')
      .mockResolvedValue({ shouldRender: false });

    mockStarters.isBackInStockNotify = false;

    render(
      <Widget
        config={{
          ...baseConfig,
          unavailableProductNotify: true,
          renderPercentage: 0,
        }}
      />,
    );

    await act(async () => {});

    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('shows the back-in-stock bubble without the opt-in balloon', () => {
    mockStarters.isBackInStockNotify = true;
    mockStarters.isOptInBalloonVisible = true;
    mockStarters.questions = ['Notify me when back in stock'];
    mockStarters.isCompactVisible = true;

    render(
      <Widget
        config={{
          ...baseConfig,
          shoppingAssistantDisabled: true,
        }}
      />,
    );

    expect(
      screen.getByText('Notify me when back in stock'),
    ).toBeInTheDocument();
    expect(document.querySelector('.weni-launcher')).toBeInTheDocument();
    expect(
      document.querySelector('.weni-opt-in-balloon'),
    ).not.toBeInTheDocument();
  });

  describe('back-in-stock bubble measurement', () => {
    function showBubble({ source = 'pdp' } = {}) {
      mockVisit.identity = 'mystore:PRODUCT-1';
      mockStarters.isBackInStockNotify = true;
      mockStarters.questions = ['Notify me when back in stock'];
      mockStarters.isCompactVisible = true;
      mockStarters.source = source;
    }

    function trackedEvents() {
      return latestService().trackStorefrontEvent.mock.calls.map(
        ([input]) => input,
      );
    }

    it('counts one appearance when the chip is on screen with the chat closed', () => {
      showBubble();

      render(<Widget config={baseConfig} />);

      expect(trackedEvents()).toEqual([
        {
          name: 'back_in_stock_offer_shown',
          attributes: {
            visitMode: 'with_shopping_assistant',
            offerFormat: 'bubble',
          },
        },
      ]);
    });

    it('sends the visit without the assistant in back-in-stock-only mode', () => {
      showBubble();

      render(
        <Widget
          config={{
            host: 'https://example.test',
            shoppingAssistantDisabled: true,
          }}
        />,
      );

      expect(trackedEvents()).toEqual([
        {
          name: 'back_in_stock_offer_shown',
          attributes: {
            visitMode: 'without_shopping_assistant',
            offerFormat: 'bubble',
          },
        },
      ]);
    });

    it('counts nothing while the chat is open', () => {
      const originalScrollIntoView = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = jest.fn();
      showBubble();

      render(<Widget config={{ ...baseConfig, startFullScreen: true }} />);

      expect(trackedEvents()).toEqual([]);
      Element.prototype.scrollIntoView = originalScrollIntoView;
    });

    it('counts the appearance once when the chip hides and shows again', () => {
      showBubble();
      const { rerender } = render(<Widget config={baseConfig} />);

      mockStarters.isCompactVisible = false;
      rerender(<Widget config={baseConfig} />);
      mockStarters.isCompactVisible = true;
      rerender(<Widget config={baseConfig} />);

      expect(trackedEvents()).toHaveLength(1);
    });

    it('counts nothing for a simulated offer', () => {
      showBubble({ source: 'manual' });

      render(<Widget config={baseConfig} />);

      expect(trackedEvents()).toEqual([]);
    });

    it('counts nothing without a visit', () => {
      showBubble();
      mockVisit.identity = null;

      render(<Widget config={baseConfig} />);

      expect(trackedEvents()).toEqual([]);
    });
  });
});
