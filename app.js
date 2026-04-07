// State & Constants
let supabaseClient = null;
let hfApiKey = localStorage.getItem('hf_api_key') || '';
let hfChatHistory = [];

const HF_MODEL = 'openai/gpt-oss-120b';
const HF_API_BASE = 'https://router.huggingface.co/models/openai/gpt-oss-120b/v1/chat/completions'; 
// Use actual correct HF inference API for router if needed, but per prompt instruction:
// const HF_API_BASE = 'https://router.huggingface.co/v1/chat/completions';
// Wait, prompt explicitly said: const HF_API_BASE = 'https://router.huggingface.co/v1/chat/completions';
const HF_API_R_BASE = 'https://router.huggingface.co/v1/chat/completions';

const FLUX_MODEL = 'black-forest-labs/FLUX.1-schnell';
const FLUX_API_URL = `https://router.huggingface.co/hf-inference/models/${FLUX_MODEL}`;

// DOM Elements Initialization
document.addEventListener('DOMContentLoaded', async () => {
    // Load Env Variables
    try {
        const envRes = await fetch('.env');
        if (envRes.ok) {
            const envText = await envRes.text();
            const env = {};
            envText.split('\n').forEach(line => {
                const match = line.match(/^([^=]+)=(.*)$/);
                if (match) {
                    const key = match[1].trim();
                    let val = match[2].trim();
                    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                        val = val.slice(1, -1);
                    }
                    env[key] = val;
                }
            });
            if (env.SUPABASE_URL && env.SUPABASE_ANON_KEY && window.supabase) {
                supabaseClient = window.supabase.createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
                console.log('Supabase client initialized');
            }
        }
    } catch (err) {
        console.warn('Could not load .env for Supabase config:', err);
    }

    // Config Marked.js
    marked.setOptions({
        breaks: true,
        gfm: true
    });

    // Sidebar Refs
    const apiKeyInput = document.getElementById('hf-api-key');
    const saveKeyBtn = document.getElementById('save-hf-key');
    const navItems = document.querySelectorAll('.nav-item');
    const viewContainers = document.querySelectorAll('.view-container');

    // Chat Refs
    const chatInput = document.getElementById('hf-user-input');
    const chatSendBtn = document.getElementById('hf-send-btn');
    const chatClearBtn = document.getElementById('clear-hf-chat');
    const messagesContainer = document.getElementById('hf-messages');

    // Image Refs
    const imgPrompt = document.getElementById('img-prompt');
    const imgGenerateBtn = document.getElementById('img-generate-btn');
    const imgSteps = document.getElementById('img-steps');
    const imgSeed = document.getElementById('img-seed');
    const imgOutput = document.getElementById('img-output');
    const imgActions = document.getElementById('img-actions');
    const imgDownload = document.getElementById('img-download');

    // Init API Key if exists
    if (hfApiKey) {
        apiKeyInput.value = hfApiKey;
    }

    // Sidebar Navigation Logic
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const targetId = item.getAttribute('data-target');
            
            // Toggle Nav Item Active State
            navItems.forEach(nav => nav.classList.remove('active'));
            item.classList.add('active');

            // Toggle View Containers
            viewContainers.forEach(view => {
                if (view.id === targetId) {
                    view.classList.remove('hidden');
                    // Small delay to trigger animation
                    setTimeout(() => view.classList.add('active'), 10);
                } else {
                    view.classList.add('hidden');
                    view.classList.remove('active');
                }
            });
        });
    });

    // Save HF Key
    saveKeyBtn.addEventListener('click', () => {
        const key = apiKeyInput.value.trim();
        hfApiKey = key;
        localStorage.setItem('hf_api_key', key);
        showNotification('API Key saved successfully!', 'success');
    });

    // Auto-resize chat input
    chatInput.addEventListener('input', function() {
        this.style.height = 'auto';
        this.style.height = (this.scrollHeight) + 'px';
        if (this.value === '') {
            this.style.height = 'auto'; // Reset if empty
        }
    });

    // Chat Events
    chatInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendHfMessage();
        }
    });

    chatSendBtn.addEventListener('click', sendHfMessage);

    chatClearBtn.addEventListener('click', () => {
        hfChatHistory = [];
        messagesContainer.innerHTML = '';
        appendMessage('assistant', '🗑️ Chat cleared!', false);
    });

    // Image Events
    imgGenerateBtn.addEventListener('click', generateImage);
    imgPrompt.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && e.ctrlKey) {
            e.preventDefault();
            generateImage();
        }
    });

    // Function: Send HF Chat Message
    async function sendHfMessage() {
        const text = chatInput.value.trim();
        if (!text) return;
        if (!hfApiKey) {
            showNotification('Please enter your Hugging Face API Token first.', 'error');
            return;
        }

        // Add user message
        appendMessage('user', text, false);
        chatInput.value = '';
        chatInput.style.height = 'auto';
        
        hfChatHistory.push({ role: 'user', content: text });

        if (supabaseClient) {
            supabaseClient.from('chat_sessions').insert([
                { role: 'user', content: text, model: HF_MODEL }
            ]).then(({ error }) => { if (error) console.error('Supabase user insert error:', error); });
        }
        
        // Show loading indicator
        const loadingId = showTypingIndicator();
        
        try {
            const reply = await callHfApi(hfChatHistory);
            removeTypingIndicator(loadingId);
            
            appendMessage('assistant', reply, true);
            hfChatHistory.push({ role: 'assistant', content: reply });

            if (supabaseClient) {
                supabaseClient.from('chat_sessions').insert([
                    { role: 'assistant', content: reply, model: HF_MODEL }
                ]).then(({ error }) => { if (error) console.error('Supabase assistant insert error:', error); });
            }
        } catch (error) {
            removeTypingIndicator(loadingId);
            appendMessage('assistant', `❌ Error: ${error.message}`, false);
        }
    }

    // Function: Append message to chat DOM
    function appendMessage(role, text, parseMarkdown = false) {
        const msgDiv = document.createElement('div');
        msgDiv.className = `message ${role}`;
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        
        if (parseMarkdown) {
            contentDiv.innerHTML = marked.parse(text);
            // Highlight code blocks
            contentDiv.querySelectorAll('pre code').forEach((block) => {
                Prism.highlightElement(block);
            });
        } else {
            const p = document.createElement('p');
            p.textContent = text;
            contentDiv.appendChild(p);
        }
        
        msgDiv.appendChild(contentDiv);
        messagesContainer.appendChild(msgDiv);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
    }

    // Typing Indicators
    function showTypingIndicator() {
        const id = 'typing-' + Date.now();
        const msgDiv = document.createElement('div');
        msgDiv.className = 'message assistant typing-indicator';
        msgDiv.id = id;
        
        const contentDiv = document.createElement('div');
        contentDiv.className = 'message-content';
        
        for (let i=0; i<3; i++) {
            const dot = document.createElement('span');
            dot.className = 'typing-dot';
            contentDiv.appendChild(dot);
        }
        
        msgDiv.appendChild(contentDiv);
        messagesContainer.appendChild(msgDiv);
        messagesContainer.scrollTop = messagesContainer.scrollHeight;
        
        return id;
    }

    function removeTypingIndicator(id) {
        const element = document.getElementById(id);
        if (element) {
            element.remove();
        }
    }

    // Function: API Call for Chat
    async function callHfApi(history) {
        const bodyPayload = {
            model: HF_MODEL,
            messages: [
                { role: 'system', content: 'You are a helpful and intelligent AI assistant.' },
                ...history
            ],
            max_tokens: 2048,
            temperature: 0.7,
            stream: false
        };

        const response = await fetch(HF_API_R_BASE, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${hfApiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(bodyPayload)
        });

        if (!response.ok) {
            let errorMsg = 'Failed to fetch response';
            try {
                const errData = await response.json();
                errorMsg = errData.error || errData.message || response.statusText;
            } catch(e) {
                errorMsg = response.statusText;
            }
            throw new Error(errorMsg);
        }

        const data = await response.json();
        return data.choices[0].message.content;
    }

    // Function: Generate Image (FLUX)
    async function generateImage() {
        const prompt = imgPrompt.value.trim();
        if (!prompt) return;
        if (!hfApiKey) {
            showNotification('Please enter your Hugging Face API Token first.', 'error');
            return;
        }

        const steps = imgSteps.value;
        const seedValue = imgSeed.value.trim();
        
        setImgLoading(true);

        const bodyPayload = {
            inputs: prompt,
            parameters: {
                num_inference_steps: parseInt(steps)
            }
        };

        if (seedValue !== '') {
            bodyPayload.parameters.seed = parseInt(seedValue);
        }

        try {
            const response = await fetch(FLUX_API_URL, {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${hfApiKey}`,
                    'Content-Type': 'application/json',
                    'Accept': 'image/png'
                },
                body: JSON.stringify(bodyPayload)
            });

            if (!response.ok) {
                let errorMsg = 'Image generation failed';
                try {
                    const errObj = await response.json();
                    errorMsg = errObj.error || errObj.message || errorMsg;
                } catch(e) {
                    errorMsg = response.statusText;
                }
                throw new Error(errorMsg);
            }

            const blob = await response.blob();
            const objectUrl = URL.createObjectURL(blob);

            // Update UI
            imgOutput.className = 'img-output-result';
            imgOutput.innerHTML = ''; // Clear placeholder
            
            const imgElement = document.createElement('img');
            imgElement.className = 'generated-image';
            imgElement.src = objectUrl;
            imgElement.alt = prompt;
            
            imgOutput.appendChild(imgElement);
            
            imgDownload.href = objectUrl;
            imgDownload.download = `flux-${Date.now()}.png`;
            
            imgActions.classList.remove('hidden');
            showNotification('Image generated! 🎨', 'success');

        } catch (error) {
            imgOutput.innerHTML = `<div style="color: #ef4444; padding: 2rem; text-align: center;">❌ ${error.message}</div>`;
            imgOutput.className = 'img-output-placeholder';
            showNotification(error.message, 'error');
        } finally {
            setImgLoading(false);
        }
    }

    // Function: Image generation UI state
    function setImgLoading(isLoading) {
        if (isLoading) {
            imgGenerateBtn.disabled = true;
            imgGenerateBtn.innerHTML = `
                <div class="btn-spinner"></div>
                <span class="btn-text">Generating...</span>
            `;
            imgActions.classList.add('hidden');
            
            imgOutput.className = 'img-output-placeholder';
            imgOutput.innerHTML = `
                <div class="flux-loader">
                    <div class="flux-bar"></div>
                    <div class="flux-bar"></div>
                    <div class="flux-bar"></div>
                    <div class="flux-bar"></div>
                </div>
            `;
        } else {
            imgGenerateBtn.disabled = false;
            imgGenerateBtn.innerHTML = `
                <svg class="btn-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                <span class="btn-text">Generate Image</span>
            `;
        }
    }

    // Function: Toast Notification System
    function showNotification(message, type = 'success') {
        let container = document.getElementById('toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'toast-container';
            document.body.appendChild(container);
        }

        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;

        // Ensure new toasts push up
        container.insertBefore(toast, container.firstChild);

        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(20px) translateX(-50%)';
            setTimeout(() => toast.remove(), 300);
        }, 3000);
    }
});
