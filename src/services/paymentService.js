/**
 * Client-Side Payment Service
 * Integrates Razorpay Gateway & Backend Verification
 */

import { apiClient } from './apiClient';

/**
 * Loads the external Razorpay Checkout SDK script dynamically
 * Fails safely if script cannot be fetched (e.g. offline/network failure)
 */
export function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      return resolve(false);
    }
    if (window.Razorpay) {
      return resolve(true);
    }

    const existingScript = document.getElementById('razorpay-checkout-script');
    if (existingScript) {
      if (existingScript.dataset.loaded === 'true') {
        return resolve(Boolean(window.Razorpay));
      }
      if (existingScript.dataset.error === 'true') {
        existingScript.remove();
      } else {
        existingScript.addEventListener('load', () => resolve(Boolean(window.Razorpay)));
        existingScript.addEventListener('error', () => resolve(false));
        return;
      }
    }

    const script = document.createElement('script');
    script.id = 'razorpay-checkout-script';
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve(Boolean(window.Razorpay));
    };
    script.onerror = () => {
      script.dataset.error = 'true';
      resolve(false);
    };
    document.body.appendChild(script);
  });
}

export const paymentService = {
  loadRazorpayScript,

  /**
   * Generates a backend-verified payment order (Razorpay or Mock)
   * The backend independently calculates the authoritative amount from the Application's frozen pricing snapshot.
   *
   * @param {object} params
   * @param {string} params.applicationId - Application _id or referenceNumber (e.g. MV-123456)
   * @param {string} [params.paymentMethod='UPI'] - Payment method (UPI, CARD, NETBANKING, etc.)
   */
  async createPaymentOrder({
    applicationId = '',
    resourceId = '',
    resourceType = 'APPLICATION',
    paymentMethod = 'UPI',
    paymentStage = 'GOVERNMENT_FEE'
  }) {
    const response = await apiClient('/payments/create-order', {
      method: 'POST',
      body: {
        ...(applicationId ? { applicationId } : {}),
        ...(resourceId ? { resourceId } : {}),
        resourceType,
        paymentMethod,
        paymentStage
      }
    });
    return response.data || response;
  },

  /**
   * Opens the Razorpay Standard Web Checkout modal with consistent failure/dismiss handling
   */
  async openRazorpayCheckout({
    orderData,
    description = 'NimuFly Payment',
    prefill = {},
    onVerified,
    onDismiss,
    onError
  }) {
    const isLoaded = await loadRazorpayScript();
    if (!isLoaded || typeof window === 'undefined' || !window.Razorpay) {
      throw new Error('Razorpay Checkout SDK failed to load. Please check your connection and try again.');
    }

    const rzp = new window.Razorpay({
      key: orderData?.keyId || import.meta.env.VITE_RAZORPAY_KEY_ID,
      amount: orderData?.amountPaise || Math.round(Number(orderData?.amount || 0) * 100),
      currency: orderData?.currency || 'INR',
      name: 'NimuFly',
      description,
      order_id: orderData?.orderId || orderData?.order_id,
      prefill,
      theme: { color: '#082B61' },
      modal: {
        ondismiss: () => {
          if (typeof onDismiss === 'function') onDismiss();
        }
      },
      handler: async (response) => {
        try {
          if (typeof onVerified === 'function') {
            await onVerified(response);
          }
        } catch (err) {
          if (typeof onError === 'function') {
            onError(err?.message || 'Payment verification failed at server.');
          }
        }
      }
    });

    rzp.on('payment.failed', (failedRes) => {
      const msg =
        failedRes?.error?.description ||
        failedRes?.error?.reason ||
        'Payment failed at gateway. Please try again.';
      if (typeof onError === 'function') onError(msg);
    });

    rzp.open();
    return rzp;
  },

  /**
   * Verifies payment completion and cryptographic HMAC-SHA256 signature
   */
  async verifyPayment({ orderId, paymentId, signature, applicationId = '', resourceId = '', resourceType = '' }) {
    const response = await apiClient('/payments/verify', {
      method: 'POST',
      body: {
        orderId,
        paymentId,
        signature,
        ...(applicationId ? { applicationId } : {}),
        ...(resourceId ? { resourceId } : {}),
        ...(resourceType ? { resourceType } : {})
      }
    });
    return response.data || response;
  }
};

export default paymentService;
