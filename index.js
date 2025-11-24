const express = require('express');
const cors = require('cors');
const axios = require('axios');
const crypto = require("crypto");

const app = express();
app.use(cors({
  origin: [
    'http://localhost:3000',
    'https://hosted-session-configurable-fronten.vercel.app'
  ],
  credentials: true
}));
app.use(express.json());
const port = 3001;

// Helper function to create axios config with merchant credentials
const createAxiosConfig = (merchantConfig) => {
  const auth = Buffer.from(`${merchantConfig.username}:${merchantConfig.password}`).toString('base64');
  return {
    headers: {
      'Content-Type': 'application/json;charset=UTF-8',
      "Access-Control-Allow-Origin": "*",
      'Authorization': `Basic ${auth}`,
      "Accept": "application/json" 
    }
  };
};

// Helper function to build gateway URL
const buildGatewayUrl = (merchantConfig, path) => {
  return `${merchantConfig.gatewayUrl}/api/rest/version/${merchantConfig.apiVersion}/merchant/${merchantConfig.merchantId}${path}`;
};

// ============================================
// HOSTED SESSION ENDPOINTS
// ============================================

// Create Session and Update with Order Amount
app.post('/create-session', async (req, res) => {
  const startTime = Date.now();
  const requestLog = {
    timestamp: new Date().toISOString(),
    endpoint: '/create-session',
    method: 'POST'
  };

  try {
    const { merchantConfig, amount, currency } = req.body;
    
    if (!merchantConfig || !amount) {
      return res.status(400).json({ 
        error: "Missing required parameters: merchantConfig and amount" 
      });
    }

    const orderId = crypto.randomBytes(8).toString("hex");
    const transactionId = crypto.randomBytes(8).toString("hex");

    // Step 1: Create Session
    const sessionData = {
      "session": {
        "authenticationLimit": 25
      }
    };

    const axiosConfig = createAxiosConfig(merchantConfig);
    const sessionUrl = buildGatewayUrl(merchantConfig, '/session');

    requestLog.createSession = {
      url: sessionUrl,
      method: 'POST',
      headers: {
        ...axiosConfig.headers,
        'Authorization': '[REDACTED]'
      },
      body: sessionData
    };

    const sessionResponse = await axios.post(sessionUrl, sessionData, axiosConfig);
    const sessionId = sessionResponse.data.session.id;

    requestLog.createSessionResponse = {
      status: sessionResponse.status,
      statusText: sessionResponse.statusText,
      data: sessionResponse.data
    };

    // Step 2: Update Session with Order
    const orderData = {
      "order": {
        "amount": amount,
        "currency": currency || merchantConfig.currency || "USD"
      }
    };

    const updateUrl = buildGatewayUrl(merchantConfig, `/session/${sessionId}`);

    requestLog.updateSession = {
      url: updateUrl,
      method: 'PUT',
      headers: {
        ...axiosConfig.headers,
        'Authorization': '[REDACTED]'
      },
      body: orderData
    };

    const updateResponse = await axios.put(updateUrl, orderData, axiosConfig);

    requestLog.updateSessionResponse = {
      status: updateResponse.status,
      statusText: updateResponse.statusText,
      data: updateResponse.data
    };

    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;

    console.log("Session Created:", sessionId);
    console.log("Order ID:", orderId);
    console.log("Transaction ID:", transactionId);

    res.json({
      sessionid: sessionId,
      orderid: orderId,
      trxid: transactionId,
      apiLog: requestLog
    });

  } catch (error) {
    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;
    requestLog.error = {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    };

    console.error("Error creating session:", error.response?.data || error.message);
    res.status(500).json({ 
      error: "Failed to create session",
      details: error.response?.data || error.message,
      apiLog: requestLog
    });
  }
});

// ============================================
// 3DS FLOW ENDPOINTS
// ============================================

// STEP 1: Initiate Authentication
// Check if 3DS is available for the card (using session)
app.post('/api/initiate-authentication', async (req, res) => {
  const startTime = Date.now();
  const requestLog = {
    timestamp: new Date().toISOString(),
    endpoint: '/api/initiate-authentication',
    method: 'POST'
  };

  try {
    console.log('[STEP 1] Initiate Authentication - Request received');

    const { merchantConfig, sessionId, orderId, transactionId } = req.body;

    if (!merchantConfig || !sessionId || !orderId || !transactionId) {
      return res.status(400).json({
        success: false,
        error: 'Missing required parameters',
        details: 'merchantConfig, sessionId, orderId, and transactionId are required'
      });
    }

    // Build request to initiate authentication using session
    const apiUrl = buildGatewayUrl(merchantConfig, `/order/${orderId}/transaction/${transactionId}`);
    
    const payload = {
      "apiOperation": "INITIATE_AUTHENTICATION",
      "authentication": {
        "channel": "PAYER_BROWSER"
      },
      "order": {
        "currency": merchantConfig.currency || "USD"
      },
      "session": {
        "id": sessionId
      }
    };

    console.log('[STEP 1] API URL:', apiUrl);
    console.log('[STEP 1] Payload:', JSON.stringify(payload, null, 2));

    requestLog.request = {
      url: apiUrl,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': '[REDACTED]'
      },
      body: payload
    };

    const axiosConfig = createAxiosConfig(merchantConfig);
    const response = await axios.put(apiUrl, payload, axiosConfig);

    requestLog.response = {
      status: response.status,
      statusText: response.statusText,
      data: response.data
    };

    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;

    console.log('[STEP 1] Response status:', response.status);
    console.log('[STEP 1] Authentication status:', response.data.authentication?.status);
    console.log('[STEP 1] Gateway recommendation:', response.data.response?.gatewayRecommendation);

    res.json({
      success: true,
      step: 1,
      data: response.data,
      authenticationStatus: response.data.authentication?.status,
      gatewayRecommendation: response.data.response?.gatewayRecommendation,
      apiLog: requestLog
    });

  } catch (error) {
    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;
    requestLog.error = {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    };

    console.error('[STEP 1] Error:', error.message);
    if (error.response) {
      console.error('[STEP 1] API Error Response:', error.response.data);
      res.status(error.response.status).json({
        success: false,
        step: 1,
        error: 'MPGS API Error',
        details: error.response.data,
        status: error.response.status,
        apiLog: requestLog
      });
    } else {
      res.status(500).json({
        success: false,
        step: 1,
        error: 'Request Error',
        details: error.message,
        apiLog: requestLog
      });
    }
  }
});

// STEP 2: Authenticate Payer
// Perform 3DS challenge (using session)
app.post('/api/authenticate-payer', async (req, res) => {
  const startTime = Date.now();
  const requestLog = {
    timestamp: new Date().toISOString(),
    endpoint: '/api/authenticate-payer',
    method: 'POST'
  };

  try {
    console.log('[STEP 2] Authenticate Payer - Request received');

    const { merchantConfig, sessionId, orderId, transactionId, amount, redirectResponseUrl } = req.body;

    if (!merchantConfig || !sessionId || !orderId || !transactionId || !amount) {
      return res.status(400).json({
        success: false,
        error: 'Missing required parameters',
        details: 'merchantConfig, sessionId, orderId, transactionId, and amount are required'
      });
    }

    const apiUrl = buildGatewayUrl(merchantConfig, `/order/${orderId}/transaction/${transactionId}`);
    
    const payload = {
      "apiOperation": "AUTHENTICATE_PAYER",
      "session": {
        "id": sessionId
      },
      "order": {
        "amount": amount,
        "currency": merchantConfig.currency || "USD"
      },
      "authentication": {
        "redirectResponseUrl": redirectResponseUrl || `${req.protocol}://${req.get('host')}/authentication-callback`
      },
      "device": {
        "browser": "MOZILLA",
        "browserDetails": {
          "3DSecureChallengeWindowSize": "FULL_SCREEN",
          "acceptHeaders": "application/json",
          "colorDepth": 24,
          "javaEnabled": true,
          "language": "en-US",
          "screenHeight": 640,
          "screenWidth": 480,
          "timeZone": 273
        }
      }
    };

    console.log('[STEP 2] API URL:', apiUrl);
    console.log('[STEP 2] Payload:', JSON.stringify(payload, null, 2));

    requestLog.request = {
      url: apiUrl,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': '[REDACTED]'
      },
      body: payload
    };

    const axiosConfig = createAxiosConfig(merchantConfig);
    const response = await axios.put(apiUrl, payload, axiosConfig);

    requestLog.response = {
      status: response.status,
      statusText: response.statusText,
      data: response.data
    };

    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;

    console.log('[STEP 2] Response status:', response.status);
    console.log('[STEP 2] Authentication status:', response.data.authentication?.status);

    // Extract HTML from various possible locations
    let redirectHtml = null;
    if (response.data.authentication?.redirect?.html) {
      redirectHtml = response.data.authentication.redirect.html;
      console.log('[STEP 2] Found HTML in authentication.redirect.html');
    } else if (response.data.authentication?.redirectHtml) {
      redirectHtml = response.data.authentication.redirectHtml;
      console.log('[STEP 2] Found HTML in authentication.redirectHtml');
    }

    res.json({
      success: true,
      step: 2,
      data: response.data,
      authenticationStatus: response.data.authentication?.status,
      redirectHtml: redirectHtml,
      gatewayRecommendation: response.data.response?.gatewayRecommendation,
      apiLog: requestLog
    });

  } catch (error) {
    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;
    requestLog.error = {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    };

    console.error('[STEP 2] Error:', error.message);
    if (error.response) {
      console.error('[STEP 2] API Error Response:', error.response.data);
      res.status(error.response.status).json({
        success: false,
        step: 2,
        error: 'MPGS API Error',
        details: error.response.data,
        status: error.response.status,
        apiLog: requestLog
      });
    } else {
      res.status(500).json({
        success: false,
        step: 2,
        error: 'Request Error',
        details: error.message,
        apiLog: requestLog
      });
    }
  }
});

// STEP 3: Authorize/Pay
// Complete payment with 3DS authentication result (using session)
app.post('/api/authorize-pay', async (req, res) => {
  const startTime = Date.now();
  const requestLog = {
    timestamp: new Date().toISOString(),
    endpoint: '/api/authorize-pay',
    method: 'POST'
  };

  try {
    console.log('[STEP 3] Authorize/Pay - Request received');

    const { merchantConfig, sessionId, orderId, transactionId } = req.body;

    if (!merchantConfig || !sessionId || !orderId || !transactionId) {
      return res.status(400).json({
        success: false,
        error: 'Missing required parameters',
        details: 'merchantConfig, sessionId, orderId, and transactionId are required'
      });
    }

    // Generate NEW transaction ID for the payment transaction
    const paymentTransactionId = crypto.randomBytes(8).toString("hex");
    console.log('[STEP 3] Authentication Transaction ID:', transactionId);
    console.log('[STEP 3] NEW Payment Transaction ID:', paymentTransactionId);

    const apiUrl = buildGatewayUrl(merchantConfig, `/order/${orderId}/transaction/${paymentTransactionId}`);
    
    const payload = {
      "apiOperation": "PAY",
      "authentication": {
        "transactionId": transactionId  // Link to the authentication transaction
      },
      "order": {
        "reference": orderId
      },
      "session": {
        "id": sessionId
      },
      "transaction": {
        "reference": paymentTransactionId
      }
    };

    console.log('[STEP 3] API URL:', apiUrl);
    console.log('[STEP 3] Payload:', JSON.stringify(payload, null, 2));

    requestLog.request = {
      url: apiUrl,
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': '[REDACTED]'
      },
      body: payload
    };

    const axiosConfig = createAxiosConfig(merchantConfig);
    const response = await axios.put(apiUrl, payload, axiosConfig);

    requestLog.response = {
      status: response.status,
      statusText: response.statusText,
      data: response.data
    };

    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;

    console.log('[STEP 3] Response status:', response.status);
    console.log('[STEP 3] Transaction result:', response.data.result);
    console.log('[STEP 3] Gateway code:', response.data.response?.gatewayCode);
    console.log('[STEP 3] Transaction type:', response.data.transaction?.type);
    console.log('[STEP 3] Amount:', response.data.transaction?.amount);

    res.json({
      success: true,
      step: 3,
      data: response.data,
      result: response.data.result,
      transactionId: paymentTransactionId,  // Return the NEW payment transaction ID
      gatewayCode: response.data.response?.gatewayCode,
      gatewayRecommendation: response.data.response?.gatewayRecommendation,
      amount: response.data.transaction?.amount,
      currency: response.data.transaction?.currency,
      authenticationStatus: response.data.transaction?.authenticationStatus,
      apiLog: requestLog
    });

  } catch (error) {
    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;
    requestLog.error = {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    };

    console.error('[STEP 3] Error:', error.message);
    if (error.response) {
      console.error('[STEP 3] API Error Response:', error.response.data);
      res.status(error.response.status).json({
        success: false,
        step: 3,
        error: 'MPGS API Error',
        details: error.response.data,
        status: error.response.status,
        apiLog: requestLog
      });
    } else {
      res.status(500).json({
        success: false,
        step: 3,
        error: 'Request Error',
        details: error.message,
        apiLog: requestLog
      });
    }
  }
});

// ============================================
// BACKWARD COMPATIBILITY ENDPOINT
// ============================================

// OLD ENDPOINT: Process Payment (Simplified Flow - No 3DS Steps)
// This combines all 3 steps into one call for backward compatibility
app.put('/process-payment', async (req, res) => {
  const startTime = Date.now();
  const requestLog = {
    timestamp: new Date().toISOString(),
    endpoint: '/process-payment',
    method: 'PUT'
  };

  try {
    const { merchantConfig, sessionId, orderId, transactionId } = req.body;

    if (!merchantConfig || !sessionId || !orderId || !transactionId) {
      return res.status(400).json({ 
        error: "Missing required parameters" 
      });
    }

    const paymentData = {
      "apiOperation": "AUTHORIZE",
      "order": {
        "reference": orderId
      },
      "session": {
        "id": sessionId
      },
      "transaction": {
        "reference": transactionId
      }
    };

    const axiosConfig = createAxiosConfig(merchantConfig);
    const paymentUrl = buildGatewayUrl(merchantConfig, `/order/${orderId}/transaction/${transactionId}`);

    requestLog.payment = {
      url: paymentUrl,
      method: 'PUT',
      headers: {
        ...axiosConfig.headers,
        'Authorization': '[REDACTED]'
      },
      body: paymentData
    };

    console.log('[SIMPLIFIED FLOW] Processing payment (no 3DS steps)...');
    const paymentResponse = await axios.put(paymentUrl, paymentData, axiosConfig);

    requestLog.paymentResponse = {
      status: paymentResponse.status,
      statusText: paymentResponse.statusText,
      data: paymentResponse.data
    };

    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;

    console.log("Payment Response:", paymentResponse.data);

    // Check if 3DS authentication is required
    const redirect3DS = paymentResponse.data.authentication?.redirect?.html;

    res.json({
      ...paymentResponse.data,
      redirect: redirect3DS,
      apiLog: requestLog
    });

  } catch (error) {
    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;
    requestLog.error = {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    };

    console.error("Error processing payment:", error.response?.data || error.message);
    res.status(500).json({ 
      error: "Failed to process payment",
      details: error.response?.data || error.message,
      apiLog: requestLog
    });
  }
});

// ============================================
// UTILITY ENDPOINTS
// ============================================

// Retrieve Transaction Status (after 3DS or for verification)
app.post('/retrieve-transaction', async (req, res) => {
  const startTime = Date.now();
  const requestLog = {
    timestamp: new Date().toISOString(),
    endpoint: '/retrieve-transaction',
    method: 'POST'
  };

  try {
    const { merchantConfig, orderId, transactionId } = req.body;

    if (!merchantConfig || !orderId || !transactionId) {
      return res.status(400).json({ 
        error: "Missing required parameters" 
      });
    }

    const axiosConfig = createAxiosConfig(merchantConfig);
    const retrieveUrl = buildGatewayUrl(merchantConfig, `/order/${orderId}/transaction/${transactionId}`);

    requestLog.retrieve = {
      url: retrieveUrl,
      method: 'GET',
      headers: {
        ...axiosConfig.headers,
        'Authorization': '[REDACTED]'
      }
    };

    const retrieveResponse = await axios.get(retrieveUrl, axiosConfig);

    requestLog.retrieveResponse = {
      status: retrieveResponse.status,
      statusText: retrieveResponse.statusText,
      data: retrieveResponse.data
    };

    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;

    console.log("Transaction Retrieved:", retrieveResponse.data);

    res.json({
      ...retrieveResponse.data,
      apiLog: requestLog
    });

  } catch (error) {
    const endTime = Date.now();
    requestLog.duration = `${endTime - startTime}ms`;
    requestLog.error = {
      message: error.message,
      response: error.response?.data,
      status: error.response?.status
    };

    console.error("Error retrieving transaction:", error.response?.data || error.message);
    res.status(500).json({ 
      error: "Failed to retrieve transaction",
      details: error.response?.data || error.message,
      apiLog: requestLog
    });
  }
});

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    endpoints: {
      hostedSession: {
        createSession: 'POST /create-session'
      },
      backwardCompatibility: {
        processPayment: 'PUT /process-payment (Simplified - No 3DS steps)'
      },
      threeDS: {
        step1: 'POST /api/initiate-authentication',
        step2: 'POST /api/authenticate-payer',
        step3: 'POST /api/authorize-pay'
      },
      utility: {
        retrieve: 'POST /retrieve-transaction',
        health: 'GET /health'
      }
    }
  });
});

app.listen(port, () => {
  console.log(`\n🚀 Payment Gateway Backend running at http://localhost:${port}`);
  console.log(`📋 Health check: http://localhost:${port}/health\n`);
  console.log('🔐 Available Endpoints:');
  console.log('  [Hosted Session]');
  console.log('    POST /create-session - Create payment session with card capture');
  console.log('  [Backward Compatible - Simplified Flow]');
  console.log('    PUT  /process-payment - Single-step payment (no 3DS steps)');
  console.log('  [3DS Authentication Flow - Complete]');
  console.log('    POST /api/initiate-authentication - Step 1: Check 3DS availability');
  console.log('    POST /api/authenticate-payer - Step 2: Perform 3DS challenge');
  console.log('    POST /api/authorize-pay - Step 3: Complete payment');
  console.log('  [Utility]');
  console.log('    POST /retrieve-transaction - Retrieve transaction status');
  console.log('    GET  /health - Health check\n');
});

module.exports = app;
