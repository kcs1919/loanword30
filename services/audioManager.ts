class AudioManager {
  private context: AudioContext | null = null;
  private readonly SAMPLE_RATE = 24000; // Gemini TTS standard

  // Singleton accessor
  private getContext(): AudioContext {
    if (!this.context) {
      const Ctx = window.AudioContext || (window as any).webkitAudioContext;
      this.context = new Ctx();
    }
    return this.context;
  }

  /**
   * Unlock AudioContext on the first user interaction.
   */
  public async unlock(): Promise<void> {
    try {
      const ctx = this.getContext();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      // Play a tiny silent buffer
      const buffer = ctx.createBuffer(1, 1, this.SAMPLE_RATE);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start(0);
      
      console.log("AudioContext unlocked");
    } catch (e) {
      console.warn("Audio unlock failed:", e);
    }
  }

  /**
   * Manually converts Int16 PCM data to a Float32 AudioBuffer.
   * This is synchronous and cannot "hang" like decodeAudioData.
   */
  private createAudioBufferFromPCM(pcmData: Int16Array): AudioBuffer {
    const ctx = this.getContext();
    const buffer = ctx.createBuffer(1, pcmData.length, this.SAMPLE_RATE);
    const channelData = buffer.getChannelData(0);
    
    // Normalize Int16 (-32768..32767) to Float32 (-1.0..1.0)
    for (let i = 0; i < pcmData.length; i++) {
      channelData[i] = pcmData[i] / 32768.0;
    }
    
    return buffer;
  }

  /**
   * playWithFetch that uses direct PCM conversion.
   * Includes a timeout race to prevent infinite loading.
   */
  public async playWithFetch(fetcher: () => Promise<Int16Array>): Promise<void> {
    const ctx = this.getContext();
    if (ctx.state === 'suspended') await ctx.resume();

    // 1. Keep-Alive Oscillator
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 440; 
    gain.gain.value = 0.0001; // Inaudible but active
    osc.start();

    try {
        // 2. Fetch Data with Timeout
        // If fetcher takes > 8s, reject to trigger fallback
        const timeoutPromise = new Promise<never>((_, reject) => 
            setTimeout(() => reject(new Error("Fetch timeout")), 8000)
        );
        
        const pcmData = await Promise.race([fetcher(), timeoutPromise]);

        // 3. Create Buffer (Sync operation, safe)
        const audioBuffer = this.createAudioBufferFromPCM(pcmData);

        // 4. Play Real Audio
        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(ctx.destination);
        
        source.start(0);

        // 5. Overlap stop: stop osc shortly after audio starts
        const now = ctx.currentTime;
        osc.stop(now + 0.1);
        
        // Cleanup osc nodes
        setTimeout(() => {
            try {
              osc.disconnect();
              gain.disconnect();
            } catch(e) {}
        }, 200);

        return new Promise((resolve) => {
            source.onended = () => resolve();
        });

    } catch (e) {
        osc.stop();
        try {
          osc.disconnect();
          gain.disconnect();
        } catch(err) {}
        throw e;
    }
  }
}

export const audioManager = new AudioManager();
