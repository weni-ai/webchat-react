import { useState, useEffect, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useChatContext } from '@/contexts/ChatContext';
import {
  isVtexPdpPage,
  extractSlugFromUrl,
  extractProductPathFromUrl,
  getVtexAccount,
  resolveProductData,
  normalizeForContext,
  buildProductContextString,
  getSelectedSkuId,
  getSkuIdFromRawProduct,
} from '@/utils/vtex';
import { createNavigationMonitor } from '@/utils/navigationMonitor';
import { sendVtexUtm, UTM_SOURCES } from '@/utils/sendVtexUtm';
import {
  recordConversationStarterEvent,
  setConversationStartersLogConfig,
} from '@/utils/conversationStartersLog';
import { useBackInStockMeasurement } from '@/hooks/useBackInStockMeasurement';
import { buildVisitIdentity } from '@/utils/backInStockMeasurement';

const MOBILE_BREAKPOINT = '(max-width: 768px)';
const MOBILE_AUTO_HIDE_MS = 5000;
const NAVIGATION_DEBOUNCE_MS = 300;
const NAVIGATION_URL_SETTLE_MS = 200;

function parseCouponPercent(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value;
  }
  return null;
}

export function useConversationStartersCore() {
  const { t } = useTranslation();
  const {
    service,
    isChatOpen,
    isConnected,
    sendMessage,
    config,
    setIsChatOpen,
    setCurrentPage,
    isInsideVTEXStore,
    currentPage,
    clearPageHistory,
    isBackInStockOnlyMode,
  } = useChatContext();
  const measurement = useBackInStockMeasurement();
  const measurementRef = useRef(measurement);
  measurementRef.current = measurement;

  const [questions, setQuestions] = useState([]);
  const [source, setSource] = useState(null);
  const [fingerprint, setFingerprint] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isCompactVisible, setIsCompactVisible] = useState(false);
  const [isHiding, setIsHiding] = useState(false);
  const [isInChatStartersDismissed, setIsInChatStartersDismissed] =
    useState(false);
  const [hasShownCompactStarters, setHasShownCompactStarters] = useState(false);
  const [isBackInStockNotify, setIsBackInStockNotify] = useState(false);
  const [productName, setProductName] = useState('');
  const [isWhatsappOffersOptIn, setIsWhatsappOffersOptIn] = useState(false);
  const [isOptInBalloonVisible, setIsOptInBalloonVisible] = useState(false);
  const [couponPercent, setCouponPercent] = useState(null);

  const pendingStarterRef = useRef(null);
  const pendingBackInStockRef = useRef(false);
  const pendingWhatsappOffersRef = useRef(false);
  const notifySkuIdRef = useRef('');
  const notifySellerRef = useRef('');
  const currentFingerprintRef = useRef(null);
  const sourceRef = useRef(source);
  const isBackInStockNotifyRef = useRef(isBackInStockNotify);
  const productNameRef = useRef(productName);
  const couponPercentRef = useRef(couponPercent);
  const mobileTimerRef = useRef(null);
  const deferredProductDataRef = useRef(null);
  const navigationDebounceRef = useRef(null);
  const navigationRetryRef = useRef(null);
  const lastHandledPathnameRef = useRef(null);
  const fetchGenerationRef = useRef(0);
  const isConnectedRef = useRef(isConnected);
  const prevIsChatOpenRef = useRef(isChatOpen);
  const wasInsideVTEXStoreRef = useRef(isInsideVTEXStore);
  const isPdpEnabledRef = useRef(config?.conversationStarters?.pdp === true);
  const isUnavailableNotifyEnabledRef = useRef(
    config?.unavailableProductNotify === true,
  );
  const isWhatsappOffersNotifyEnabledRef = useRef(
    config?.whatsappOffersNotify === true,
  );
  const isBackInStockOnlyModeRef = useRef(false);
  const isChatOpenRef = useRef(isChatOpen);
  const setIsChatOpenRef = useRef(setIsChatOpen);
  const clearPageHistoryRef = useRef(clearPageHistory);

  sourceRef.current = source;
  isBackInStockNotifyRef.current = isBackInStockNotify;
  productNameRef.current = productName;
  couponPercentRef.current = couponPercent;
  isConnectedRef.current = isConnected;
  isPdpEnabledRef.current = config?.conversationStarters?.pdp === true;
  isUnavailableNotifyEnabledRef.current =
    config?.unavailableProductNotify === true;
  isWhatsappOffersNotifyEnabledRef.current =
    config?.whatsappOffersNotify === true;
  isBackInStockOnlyModeRef.current =
    isBackInStockOnlyMode ||
    (config?.unavailableProductNotify === true &&
      !config?.embedded &&
      service?.isRenderEnabled?.() === false);
  isChatOpenRef.current = isChatOpen;
  setIsChatOpenRef.current = setIsChatOpen;
  clearPageHistoryRef.current = clearPageHistory;
  setConversationStartersLogConfig(config || {});

  const clearMobileTimer = useCallback(() => {
    if (mobileTimerRef.current) {
      clearTimeout(mobileTimerRef.current);
      mobileTimerRef.current = null;
    }
  }, []);

  const startMobileAutoHide = useCallback(() => {
    clearMobileTimer();
    const isMobile = window.matchMedia(MOBILE_BREAKPOINT).matches;
    if (!isMobile) return;

    mobileTimerRef.current = setTimeout(() => {
      setIsHiding(true);
      setTimeout(() => {
        setIsCompactVisible(false);
        setIsHiding(false);
      }, 250);
    }, MOBILE_AUTO_HIDE_MS);
  }, [clearMobileTimer]);

  const resetStartersState = useCallback(() => {
    setQuestions([]);
    setSource(null);
    setFingerprint(null);
    setIsLoading(false);
    setIsCompactVisible(false);
    setIsHiding(false);
    setIsInChatStartersDismissed(false);
    setIsBackInStockNotify(false);
    setProductName('');
    setIsWhatsappOffersOptIn(false);
    setIsOptInBalloonVisible(false);
    setCouponPercent(null);
    clearMobileTimer();
    currentFingerprintRef.current = null;
    deferredProductDataRef.current = null;
    pendingBackInStockRef.current = false;
    pendingWhatsappOffersRef.current = false;
    notifySkuIdRef.current = '';
    notifySellerRef.current = '';
  }, [clearMobileTimer]);

  const showBackInStockNotify = useCallback(
    (name, meta = {}) => {
      const resolvedName = name || '';
      notifySkuIdRef.current = meta.skuId || '';
      notifySellerRef.current = meta.seller || '';
      setProductName(resolvedName);
      setIsBackInStockNotify(true);
      setQuestions([t('back_in_stock.notify_me_cta')]);
      setIsCompactVisible(true);
      setIsInChatStartersDismissed(false);
      setIsLoading(false);
      startMobileAutoHide();
    },
    [startMobileAutoHide, t],
  );

  const openBackInStockPage = useCallback(
    (name) => {
      if (!setCurrentPage) return;
      setCurrentPage({
        view: 'back-in-stock-notify',
        title: t('back_in_stock.form_title'),
        props: {
          productName: name || productNameRef.current || '',
          skuId: notifySkuIdRef.current || getSelectedSkuId() || '',
          seller: notifySellerRef.current || '',
        },
      });
    },
    [setCurrentPage, t],
  );

  const markBubblePanelOpened = useCallback(() => {
    measurementRef.current.markPanelOpened({
      offerFormat: 'bubble',
      source: sourceRef.current === 'manual' ? 'manual' : 'pdp',
      skuId: notifySkuIdRef.current,
    });
  }, []);

  const getWhatsappOffersFormTitle = useCallback(
    (percent) => {
      if (percent != null) {
        return t('whatsapp_offers_opt_in.coupon_form_title', { percent });
      }
      return t('whatsapp_offers_opt_in.form_title');
    },
    [t],
  );

  const showWhatsappOffersOptIn = useCallback((percent) => {
    setQuestions([]);
    setIsCompactVisible(false);
    setIsHiding(false);
    setCouponPercent(percent);
    setIsWhatsappOffersOptIn(true);
    setIsOptInBalloonVisible(true);
    setIsInChatStartersDismissed(false);
    setIsLoading(false);
  }, []);

  const openWhatsappOffersPage = useCallback(
    (percent) => {
      if (!setCurrentPage) return;
      const resolvedPercent =
        percent != null ? percent : couponPercentRef.current;
      setCurrentPage({
        view: 'whatsapp-offers-opt-in',
        title: getWhatsappOffersFormTitle(resolvedPercent),
        props: { couponPercent: resolvedPercent },
      });
    },
    [getWhatsappOffersFormTitle, setCurrentPage],
  );

  const requestStarters = useCallback(
    (productData) => {
      if (!service) {
        recordConversationStarterEvent('ws_request', 'warn', {
          reason: 'no_service',
        });
        return;
      }

      try {
        if (isConnectedRef.current) {
          recordConversationStarterEvent('ws_request', 'info', {
            account: productData?.account,
            linkText: productData?.linkText,
            productPath: productData?.productPath,
            productName: productData?.productName,
          });
          service.getStarters(productData);
        } else {
          recordConversationStarterEvent('ws_deferred', 'info', {
            account: productData?.account,
            linkText: productData?.linkText,
            productPath: productData?.productPath,
            connectOn: config?.connectOn,
          });
          deferredProductDataRef.current = productData;
          if (config?.connectOn === 'demand') {
            service.connect();
          }
        }
      } catch (error) {
        recordConversationStarterEvent('ws_request_error', 'error', {
          message: error?.message || 'getStarters_failed',
        });
        setIsLoading(false);
      }
    },
    [service, config?.connectOn],
  );

  const detectAndFetchPdp = useCallback(async () => {
    // Product detection also feeds the back-in-stock offer, so it runs when
    // starters are off. Starters themselves still require conversationStarters.pdp.
    const shouldResolveProduct =
      isPdpEnabledRef.current || isUnavailableNotifyEnabledRef.current;
    if (!shouldResolveProduct) {
      recordConversationStarterEvent('skip', 'info', {
        reason: 'pdp_disabled',
      });
      return;
    }
    if (!isVtexPdpPage()) {
      recordConversationStarterEvent('skip', 'info', {
        reason: 'not_pdp',
        pathname: window.location.pathname,
      });
      measurementRef.current.endVisit('not_pdp');
      return;
    }

    const slug = extractSlugFromUrl();
    if (!slug) {
      recordConversationStarterEvent('skip', 'info', { reason: 'no_slug' });
      measurementRef.current.endVisit('not_pdp');
      return;
    }

    const account = getVtexAccount();
    if (!account) {
      recordConversationStarterEvent('skip', 'info', { reason: 'no_account' });
      measurementRef.current.endVisit('not_pdp');
      return;
    }

    const productPath = extractProductPathFromUrl();
    const newFingerprint = `${account}:${productPath || slug}`;
    const generation = ++fetchGenerationRef.current;

    recordConversationStarterEvent('attempt', 'info', {
      fingerprint: newFingerprint,
      slug,
      account,
      productPath,
      generation,
    });

    currentFingerprintRef.current = newFingerprint;
    setFingerprint(newFingerprint);
    setIsLoading(true);
    setSource('pdp');

    const result = await resolveProductData(slug, account);
    if (generation !== fetchGenerationRef.current) {
      recordConversationStarterEvent('ws_discarded', 'warn', {
        reason: 'stale_generation',
        generation,
        currentGeneration: fetchGenerationRef.current,
      });
      return;
    }

    if (!result) {
      recordConversationStarterEvent('product_resolve_failed', 'warn', {
        slug,
        account,
      });
      measurementRef.current.endVisit('navigation');
      setIsLoading(false);
      return;
    }

    recordConversationStarterEvent('product_resolved', 'info', {
      source: result.source,
      account: result.productData?.account,
      linkText: result.productData?.linkText,
      productPath: result.productData?.productPath,
      productName: result.productData?.productName,
    });

    if (currentFingerprintRef.current !== newFingerprint) {
      recordConversationStarterEvent('ws_discarded', 'warn', {
        reason: 'fingerprint_changed',
        fingerprint: newFingerprint,
      });
      return;
    }

    const selectedSkuId =
      getSelectedSkuId() ||
      getSkuIdFromRawProduct(result.rawProduct, result.source);
    const normalized = normalizeForContext(result.rawProduct, result.source);
    if (isUnavailableNotifyEnabledRef.current) {
      measurementRef.current.startVisit(
        buildVisitIdentity(
          account,
          normalized?.productId,
          window.location.pathname,
        ),
      );
    }
    const contextString = buildProductContextString(normalized, selectedSkuId);
    if (contextString && service) {
      recordConversationStarterEvent('context_set', 'info', {
        length: contextString.length,
        skuId: selectedSkuId || '',
      });
      service.setContext(contextString);
    }

    const resolvedProductName =
      normalized?.productName || result.productData?.productName || '';

    if (
      isUnavailableNotifyEnabledRef.current &&
      service?.evaluateBackInStockOffer
    ) {
      try {
        const offer = service.evaluateBackInStockOffer({
          product: normalized,
          selectedSkuId,
        });
        if (offer?.isUnavailable) {
          recordConversationStarterEvent('divert_back_in_stock', 'info', {
            skuId: selectedSkuId || '',
            productName: resolvedProductName,
          });
          showBackInStockNotify(resolvedProductName, {
            skuId: offer.skuId || '',
            seller: offer.seller || '',
          });
          return;
        }
      } catch {
        recordConversationStarterEvent('back_in_stock_evaluate_error', 'warn', {
          skuId: selectedSkuId || '',
        });
      }
    }

    if (!isPdpEnabledRef.current) {
      recordConversationStarterEvent('skip', 'info', {
        reason: 'starters_disabled',
        fingerprint: currentFingerprintRef.current,
      });
      setIsLoading(false);
      return;
    }

    if (isBackInStockOnlyModeRef.current) {
      setIsLoading(false);
      return;
    }

    requestStarters(result.productData);
  }, [requestStarters, service, showBackInStockNotify]);

  const applyNavigationChange = useCallback(() => {
    const pathname = window.location.pathname;
    if (pathname === lastHandledPathnameRef.current) {
      return false;
    }

    lastHandledPathnameRef.current = pathname;
    fetchGenerationRef.current += 1;
    setHasShownCompactStarters(false);

    recordConversationStarterEvent('nav_clear', 'info', { pathname });

    if (!service) return true;

    if (isBackInStockOnlyModeRef.current && isChatOpenRef.current) {
      setIsChatOpenRef.current(false);
      clearPageHistoryRef.current?.();
    }

    service.clearStarters();
    service.setContext('');
    resetStartersState();

    if (isPdpEnabledRef.current || isUnavailableNotifyEnabledRef.current) {
      detectAndFetchPdp();
    }

    return true;
  }, [detectAndFetchPdp, resetStartersState, service]);

  const scheduleNavigationHandling = useCallback(() => {
    clearTimeout(navigationDebounceRef.current);
    clearTimeout(navigationRetryRef.current);

    navigationDebounceRef.current = setTimeout(() => {
      applyNavigationChange();

      navigationRetryRef.current = setTimeout(() => {
        applyNavigationChange();
      }, NAVIGATION_URL_SETTLE_MS);
    }, NAVIGATION_DEBOUNCE_MS);
  }, [applyNavigationChange]);

  const removeQuestionFromList = useCallback((question) => {
    setQuestions((prev) => {
      const idx = prev.findIndex((q) => q === question);
      if (idx === -1) return prev;
      return prev.filter((_, i) => i !== idx);
    });
  }, []);

  const handleBackInStockClick = useCallback(() => {
    clearMobileTimer();
    setIsInChatStartersDismissed(true);
    setIsCompactVisible(false);
    setQuestions([]);

    if (isChatOpen) {
      openBackInStockPage(productNameRef.current);
      markBubblePanelOpened();
    } else {
      pendingBackInStockRef.current = true;
      setIsChatOpen(true);
    }
  }, [
    clearMobileTimer,
    isChatOpen,
    openBackInStockPage,
    markBubblePanelOpened,
    setIsChatOpen,
  ]);

  const handleWhatsappOffersClick = useCallback(() => {
    setIsOptInBalloonVisible(false);

    if (isChatOpen) {
      openWhatsappOffersPage(couponPercentRef.current);
      setIsWhatsappOffersOptIn(false);
    } else {
      pendingWhatsappOffersRef.current = true;
      setIsChatOpen(true);
    }
  }, [isChatOpen, openWhatsappOffersPage, setIsChatOpen]);

  const dismissWhatsappOffersBalloon = useCallback(() => {
    setIsOptInBalloonVisible(false);
    setIsWhatsappOffersOptIn(false);
    setCouponPercent(null);
    pendingWhatsappOffersRef.current = false;
  }, []);

  const handleFullStarterClick = useCallback(
    (question) => {
      if (isBackInStockNotifyRef.current) {
        handleBackInStockClick();
        return;
      }

      clearMobileTimer();
      removeQuestionFromList(question);
      setIsInChatStartersDismissed(true);
      recordConversationStarterEvent('click', 'info', {
        from: 'full',
        questionLength: question?.length,
      });
      void sendVtexUtm(service, UTM_SOURCES.CONV_STARTER, { silent: true });
      if (isChatOpen) {
        sendMessage(question, {
          skipUtm: true,
          fromConversationStarter: true,
        });
      } else {
        pendingStarterRef.current = question;
        setIsChatOpen(true);
      }
    },
    [
      isChatOpen,
      sendMessage,
      service,
      setIsChatOpen,
      clearMobileTimer,
      removeQuestionFromList,
      handleBackInStockClick,
    ],
  );

  const handleCompactStarterClick = useCallback(
    (question) => {
      if (isBackInStockNotifyRef.current) {
        handleBackInStockClick();
        return;
      }

      clearMobileTimer();
      if (isChatOpen) {
        handleFullStarterClick(question);
        return;
      }
      removeQuestionFromList(question);
      setIsInChatStartersDismissed(true);
      recordConversationStarterEvent('click', 'info', {
        from: 'compact',
        questionLength: question?.length,
      });
      pendingStarterRef.current = question;
      setIsChatOpen(true);
    },
    [
      isChatOpen,
      handleFullStarterClick,
      setIsChatOpen,
      clearMobileTimer,
      removeQuestionFromList,
      handleBackInStockClick,
    ],
  );

  const clearStarters = useCallback(() => {
    resetStartersState();
    if (service) {
      service.clearStarters();
      service.setContext('');
    }
  }, [resetStartersState, service]);

  useEffect(() => {
    if (!isChatOpen) return;

    // Once per closed-to-open while the offer is active. A later render in
    // the same open session must not cover the conversation after back.
    const openedNow = !prevIsChatOpenRef.current;
    const shouldOpenBackInStock =
      pendingBackInStockRef.current ||
      (openedNow && isBackInStockNotifyRef.current);

    if (shouldOpenBackInStock) {
      pendingBackInStockRef.current = false;
      openBackInStockPage(productNameRef.current);
      markBubblePanelOpened();
      return;
    }

    if (
      isBackInStockOnlyModeRef.current &&
      !isBackInStockNotifyRef.current &&
      !pendingBackInStockRef.current &&
      currentPage?.view !== 'back-in-stock-notify'
    ) {
      setIsChatOpen(false);
      return;
    }

    if (pendingWhatsappOffersRef.current) {
      pendingWhatsappOffersRef.current = false;
      openWhatsappOffersPage(couponPercentRef.current);
      setIsWhatsappOffersOptIn(false);
      return;
    }

    if (!pendingStarterRef.current) return;

    if (isConnected) {
      void sendVtexUtm(service, UTM_SOURCES.CONV_STARTER, { silent: true });
      sendMessage(pendingStarterRef.current, {
        skipUtm: true,
        fromConversationStarter: true,
      });
      pendingStarterRef.current = null;
    }
  }, [
    isChatOpen,
    isConnected,
    sendMessage,
    service,
    openBackInStockPage,
    markBubblePanelOpened,
    openWhatsappOffersPage,
    currentPage,
    setIsChatOpen,
  ]);

  useEffect(() => {
    const wasOpen = prevIsChatOpenRef.current;
    prevIsChatOpenRef.current = isChatOpen;

    if (wasOpen && !isChatOpen && questions.length > 0) {
      setIsCompactVisible(true);
      setIsHiding(false);
      startMobileAutoHide();
    }

    if (wasOpen && !isChatOpen && isWhatsappOffersOptIn) {
      setIsOptInBalloonVisible(true);
    }
  }, [
    isChatOpen,
    questions.length,
    startMobileAutoHide,
    isWhatsappOffersOptIn,
  ]);

  useEffect(() => {
    if (!service) return;

    const handleStartersReceived = (data) => {
      const hasValidFingerprint = currentFingerprintRef.current;
      const isPdpSource = sourceRef.current === 'pdp';
      const shouldAccept = !isPdpSource || hasValidFingerprint;

      if (shouldAccept) {
        setIsBackInStockNotify(false);
        setIsWhatsappOffersOptIn(false);
        setIsOptInBalloonVisible(false);
        setCouponPercent(null);
        const nextQuestions = data.questions?.slice(0, 3) || [];
        recordConversationStarterEvent('ws_success', 'info', {
          questionCount: nextQuestions.length,
          status: data.status,
          fingerprint: currentFingerprintRef.current,
        });
        setQuestions(nextQuestions);
        setIsCompactVisible(true);
        setIsInChatStartersDismissed(false);
        setIsLoading(false);
        if (nextQuestions.length > 0) {
          setHasShownCompactStarters(true);
        }
        startMobileAutoHide();
      } else {
        recordConversationStarterEvent('ws_discarded', 'warn', {
          reason: 'invalid_fingerprint',
          questionCount: data.questions?.length,
        });
      }
    };

    const handleStartersError = (data) => {
      const code = data?.data?.code || data?.code;
      recordConversationStarterEvent('ws_error', 'error', {
        error: data?.error,
        code,
        account: data?.data?.account,
        linkText: data?.data?.linkText,
        productPath: data?.data?.productPath,
        durationMs: data?.data?.duration_ms,
      });
      if (code === 'STARTERS_IN_FLIGHT') return;
      setIsLoading(false);
    };

    const handleStartersDiscarded = (payload) => {
      recordConversationStarterEvent('ws_discarded', 'warn', {
        reason: payload?.reason || 'stale_fingerprint',
        questionCount: payload?.data?.questions?.length,
      });
    };

    const handleConnected = () => {
      if (isBackInStockOnlyModeRef.current) return;
      if (deferredProductDataRef.current) {
        const productData = deferredProductDataRef.current;
        deferredProductDataRef.current = null;
        recordConversationStarterEvent('ws_request_flushed', 'info', {
          account: productData?.account,
          linkText: productData?.linkText,
          productPath: productData?.productPath,
        });
        try {
          service.getStarters(productData);
        } catch (error) {
          recordConversationStarterEvent('ws_request_error', 'error', {
            message: error?.message || 'getStarters_failed',
          });
          setIsLoading(false);
        }
      }
    };

    const handleManualStarters = (manualQuestions) => {
      setIsBackInStockNotify(false);
      setProductName('');
      notifySkuIdRef.current = '';
      notifySellerRef.current = '';
      setIsWhatsappOffersOptIn(false);
      setIsOptInBalloonVisible(false);
      setCouponPercent(null);
      const nextQuestions = manualQuestions.slice(0, 3);
      setQuestions(nextQuestions);
      setSource('manual');
      setFingerprint(null);
      setIsCompactVisible(true);
      setIsInChatStartersDismissed(false);
      setIsLoading(false);
      currentFingerprintRef.current = null;
      if (nextQuestions.length > 0) {
        setHasShownCompactStarters(true);
      }
      startMobileAutoHide();
    };

    const handleSimulateUnavailable = (payload = {}) => {
      const name =
        typeof payload?.productName === 'string' && payload.productName.trim()
          ? payload.productName.trim()
          : 'Sample Product';
      setSource('manual');
      setFingerprint(null);
      currentFingerprintRef.current = null;
      showBackInStockNotify(name);
    };

    const handleSimulateBackInStockPage = (payload = {}) => {
      const name =
        typeof payload?.productName === 'string' && payload.productName.trim()
          ? payload.productName.trim()
          : 'Sample Product';
      notifySkuIdRef.current =
        typeof payload?.skuId === 'string' ? payload.skuId : '';
      notifySellerRef.current =
        typeof payload?.seller === 'string' ? payload.seller : '';
      setProductName(name);
      productNameRef.current = name;
      openBackInStockPage(name);
    };

    const handleSimulateWhatsappOffers = (payload = {}) => {
      if (!isWhatsappOffersNotifyEnabledRef.current) return;

      setSource('manual');
      setFingerprint(null);
      currentFingerprintRef.current = null;
      showWhatsappOffersOptIn(parseCouponPercent(payload?.couponPercent));
    };

    const handleStartersClear = () => {
      resetStartersState();
      service.clearStarters();
      service.setContext('');
    };

    service.on('starters:received', handleStartersReceived);
    service.on('starters:error', handleStartersError);
    service.on('starters:discarded', handleStartersDiscarded);
    service.on('connected', handleConnected);
    service.on('starters:set-manual', handleManualStarters);
    service.on('starters:simulate-unavailable', handleSimulateUnavailable);
    service.on(
      'starters:simulate-back-in-stock-page',
      handleSimulateBackInStockPage,
    );
    service.on(
      'starters:simulate-whatsapp-offers',
      handleSimulateWhatsappOffers,
    );
    service.on('starters:clear', handleStartersClear);

    if (isConnected) {
      handleConnected();
    }

    return () => {
      service.off('starters:received', handleStartersReceived);
      service.off('starters:error', handleStartersError);
      service.off('starters:discarded', handleStartersDiscarded);
      service.off('connected', handleConnected);
      service.off('starters:set-manual', handleManualStarters);
      service.off('starters:simulate-unavailable', handleSimulateUnavailable);
      service.off(
        'starters:simulate-back-in-stock-page',
        handleSimulateBackInStockPage,
      );
      service.off(
        'starters:simulate-whatsapp-offers',
        handleSimulateWhatsappOffers,
      );
      service.off('starters:clear', handleStartersClear);
    };
  }, [
    service,
    isConnected,
    startMobileAutoHide,
    showBackInStockNotify,
    showWhatsappOffersOptIn,
    openBackInStockPage,
    resetStartersState,
  ]);

  useEffect(() => {
    if (!service) return;

    lastHandledPathnameRef.current = window.location.pathname;
    recordConversationStarterEvent('init', 'info', {
      pdpEnabled: isPdpEnabledRef.current,
      unavailableProductNotify: isUnavailableNotifyEnabledRef.current,
      pathname: window.location.pathname,
      account: getVtexAccount(),
      isConnected: isConnectedRef.current,
      connectOn: config?.connectOn,
      shoppingAssistantDisabled: config?.shoppingAssistantDisabled === true,
    });
    detectAndFetchPdp();

    const monitor = createNavigationMonitor(scheduleNavigationHandling);

    monitor.start();

    return () => {
      monitor.stop();
      clearTimeout(navigationDebounceRef.current);
      clearTimeout(navigationRetryRef.current);
      clearMobileTimer();
    };
  }, [
    service,
    detectAndFetchPdp,
    scheduleNavigationHandling,
    clearMobileTimer,
  ]);

  useEffect(() => {
    const accountArrivedAfterMount =
      isInsideVTEXStore && !wasInsideVTEXStoreRef.current;
    wasInsideVTEXStoreRef.current = isInsideVTEXStore;

    if (accountArrivedAfterMount && service) {
      detectAndFetchPdp();
    }
  }, [isInsideVTEXStore, service, detectAndFetchPdp]);

  return {
    questions,
    source,
    fingerprint,
    isLoading,
    isCompactVisible,
    isHiding,
    isInChatStartersDismissed,
    hasShownCompactStarters,
    isBackInStockNotify,
    productName,
    isWhatsappOffersOptIn,
    isOptInBalloonVisible,
    couponPercent,
    handleCompactStarterClick,
    handleFullStarterClick,
    handleWhatsappOffersClick,
    dismissWhatsappOffersBalloon,
    clearStarters,
  };
}

export default useConversationStartersCore;
