import { describe, expect, it } from 'vitest'
import { detectCoachIntent } from './coach-intent.js'

describe('detectCoachIntent', () => {
  describe('Mode B: create_plan intent', () => {
    it('detects Turkish program/plan creation requests', () => {
      expect(detectCoachIntent('program yaz')).toBe('create_plan')
      expect(detectCoachIntent('Bana 4 günlük hypertrophy split hazırla')).toBe('create_plan')
      expect(detectCoachIntent('Yeni bir antrenman programı oluştur')).toBe('create_plan')
      expect(detectCoachIntent('Bana bir program yap')).toBe('create_plan')
      expect(detectCoachIntent('plan hazırla')).toBe('create_plan')
      expect(detectCoachIntent('plan oluştur')).toBe('create_plan')
      expect(detectCoachIntent('yeni rutin yap')).toBe('create_plan')
      expect(detectCoachIntent('yeni bir rutin oluştur')).toBe('create_plan')
      expect(detectCoachIntent('bana 3 günlük split kur')).toBe('create_plan')
      expect(detectCoachIntent('Antrenman programı önerir misin?')).toBe('create_plan')
      expect(detectCoachIntent('Yeni bir plan istiyorum')).toBe('create_plan')
    })

    it('detects English program/plan creation requests', () => {
      expect(detectCoachIntent('create program')).toBe('create_plan')
      expect(detectCoachIntent('build plan')).toBe('create_plan')
      expect(detectCoachIntent('create a new workout plan')).toBe('create_plan')
      expect(detectCoachIntent('Build me a 3-day split')).toBe('create_plan')
      expect(detectCoachIntent('make a routine for chest and back')).toBe('create_plan')
      expect(detectCoachIntent('design a strength program')).toBe('create_plan')
      expect(detectCoachIntent('give me a fresh training plan')).toBe('create_plan')
      expect(detectCoachIntent('Generate a workout routine')).toBe('create_plan')
      expect(detectCoachIntent('I want a new workout split')).toBe('create_plan')
    })
  })

  describe('Review and modification intent', () => {
    it('detects Turkish routine review and exercise modification requests', () => {
      expect(detectCoachIntent('rutinimi incele')).toBe('review_plan')
      expect(detectCoachIntent('programımı gözden geçir')).toBe('review_plan')
      expect(detectCoachIntent('antrenmanımı değerlendir')).toBe('review_plan')
      expect(detectCoachIntent('hareketi değiştir')).toBe('review_plan')
      expect(detectCoachIntent('egzersizi değiştir')).toBe('review_plan')
      expect(detectCoachIntent('rutinimi güncelle')).toBe('review_plan')
      expect(detectCoachIntent('programı optimize et')).toBe('review_plan')
    })

    it('detects English routine review and exercise modification requests', () => {
      expect(detectCoachIntent('review my routine')).toBe('review_plan')
      expect(detectCoachIntent('review my plan')).toBe('review_plan')
      expect(detectCoachIntent('review my training')).toBe('review_plan')
      expect(detectCoachIntent('check my program')).toBe('review_plan')
      expect(detectCoachIntent('change exercise')).toBe('review_plan')
      expect(detectCoachIntent('swap this exercise')).toBe('review_plan')
      expect(detectCoachIntent('modify my routine')).toBe('review_plan')
      expect(detectCoachIntent('improve my plan')).toBe('review_plan')
    })
  })

  describe('Mode A: Default ask intent (Q&A, Data Interpretation, Nutrition)', () => {
    it('defaults general questions and sports nutrition queries to ask', () => {
      expect(detectCoachIntent('Bugünkü antrenmanım nasıldı?')).toBe('ask')
      expect(detectCoachIntent('Son 7 günlük kalori ve antrenman performansımı analiz et')).toBe('ask')
      expect(detectCoachIntent('Bugünkü makrolarım antrenman hacmime uygun mu?')).toBe('ask')
      expect(detectCoachIntent('Güç artışı / toparlanma için beslenmemde neyi düzeltmeliyim?')).toBe('ask')
      expect(detectCoachIntent('Kaç gram protein almalıyım?')).toBe('ask')
      expect(detectCoachIntent('Dünkü antrenmanda omuzum ağrıdı')).toBe('ask')
      expect(detectCoachIntent('Bench press formunu anlatır mısın?')).toBe('ask')
      expect(detectCoachIntent('How much rest between sets?')).toBe('ask')
      expect(detectCoachIntent('Should I deload this week?')).toBe('ask')
      expect(detectCoachIntent('What do you think about creatine?')).toBe('ask')
      expect(detectCoachIntent('Is my training volume too high?')).toBe('ask')
      expect(detectCoachIntent('Quanto recupero tra le serie?')).toBe('ask')
    })

    it('keeps discussion of program details in ask mode when not requesting creation or review', () => {
      expect(detectCoachIntent('Programımdaki bench press hakkında ne düşünüyorsun?')).toBe('ask')
      expect(detectCoachIntent('Dünkü program çok zordu')).toBe('ask')
      expect(detectCoachIntent('I love my current routine')).toBe('ask')
      expect(detectCoachIntent('How is my squat progression going?')).toBe('ask')
    })

    it('handles empty, null, or invalid inputs safely', () => {
      expect(detectCoachIntent('')).toBe('ask')
      expect(detectCoachIntent('   ')).toBe('ask')
      expect(detectCoachIntent(null)).toBe('ask')
      expect(detectCoachIntent(undefined)).toBe('ask')
      expect(detectCoachIntent(123)).toBe('ask')
      expect(detectCoachIntent({})).toBe('ask')
    })
  })
})
