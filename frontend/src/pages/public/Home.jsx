// ============================================
// FILE: src/pages/public/Home.jsx
// PURPOSE: Home/Landing page - EXACT match to Flutter HomePage
// DESIGN: Hero carousel, auto-slide, footer (P3a: the vision card is gone)
// ============================================

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import PublicHeader, { PUBLIC_HEADER_HEIGHT } from '../../components/PublicHeader';
import PublicFooter from '../../components/PublicFooter';
import SignInChooser from '../../components/SignInChooser';
import { Pause, Play } from 'lucide-react';
import { viewportHeight } from '../../lib/viewportHeight';

const Home = () => {
  const [currentPage, setCurrentPage] = useState(0);
  const [trackPos, setTrackPos] = useState(0);
  const [snap, setSnap] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  // Two rows on a phone (brand over links), one row on a desktop.
  const navHeight = isMobile ? PUBLIC_HEADER_HEIGHT.mobile : PUBLIC_HEADER_HEIGHT.desktop;
  const [paused, setPaused] = useState(false);
  const autoSlideRef = useRef(null);
  // The open Sign In chooser has to sit above the slideshow controls.
  const [chooserOpen, setChooserOpen] = useState(false);

  // The carousel advances on its own, so it must honour a reduced-motion
  // preference and it must be stoppable - WCAG 2.2.2 (Pause, Stop, Hide).
  const reduceMotion = typeof window !== 'undefined'
    && window.matchMedia
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const carouselImages = [
    '/capstonebackground.jpg',
    '/capstoneimage1.jpg',
    '/about/turnover-05-gazebo.jpg',
    '/capstoneimage3.jpg',
  ];
  const slides = [...carouselImages, carouselImages[0]];

  // Check mobile on mount and resize
  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 1100);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Auto slide carousel - FIXED: uses useCallback for stable reference
  const startAutoSlide = useCallback(() => {
    if (reduceMotion || paused) return;
    autoSlideRef.current = setTimeout(() => {
      if (currentPage === carouselImages.length - 1) {
        setCurrentPage(0);
        setTrackPos(carouselImages.length);
      } else {
        const nextPage = currentPage + 1;
        setCurrentPage(nextPage);
        setTrackPos(nextPage);
      }
    }, 4000);
  }, [carouselImages.length, currentPage, reduceMotion, paused]);

  useEffect(() => {
    startAutoSlide();
    return () => clearTimeout(autoSlideRef.current);
  }, [currentPage, startAutoSlide]);

  // ============================================
  // HERO SECTION - FIXED CAROUSEL
  // ============================================
  const HeroSection = () => (
    <div
      className="relative w-full overflow-hidden"
      style={{ height: `min(870px, calc(${viewportHeight(100)} - ${navHeight}px))`, minHeight: '560px' }}
    >
      {/* Carousel Images - FIXED: minWidth instead of w-full, removed overflow-hidden from track */}
      <div 
        className="absolute inset-0 flex transition-transform duration-700 ease-in-out"
        onTransitionEnd={(e) => {
          if (e.target !== e.currentTarget || e.propertyName !== 'transform' || trackPos !== carouselImages.length) return;
          setSnap(true);
          setTrackPos(0);
          requestAnimationFrame(() => {
            requestAnimationFrame(() => setSnap(false));
          });
        }}
        style={{ 
          transform: `translateX(-${trackPos * 100}%)`,
          transition: snap || reduceMotion ? 'none' : 'transform 700ms ease-in-out',
          willChange: 'transform'
        }}
      >
        {slides.map((img, index) => (
          <div 
            key={index}
            aria-hidden={index === carouselImages.length ? 'true' : undefined}
            className="h-full flex-shrink-0"
            style={{ 
              minWidth: '100%',        // FIXED: ensures each slide is exactly 100% width
              backgroundImage: `url(${img})`,
              backgroundSize: 'cover',
              backgroundPosition: 'center'
            }}
          />
        ))}
      </div>

      {/* Gradient Overlay */}
      <div 
        className="absolute inset-0"
        style={{
          background: isMobile
            ? 'linear-gradient(to bottom, rgba(0,29,78,0.30) 0%, rgba(0,29,78,0.72) 45%, rgba(0,29,78,0.88) 100%)'
            : 'linear-gradient(to right, rgba(0,29,78,0.9) 0%, rgba(0,29,78,0.4) 50%, transparent 100%)'
        }}
      />

      {/* Hero Content */}
      <div 
        className={`relative ${chooserOpen ? 'z-30' : 'z-10'} flex flex-col justify-center h-full`}
        style={{ paddingLeft: isMobile ? '24px' : '60px', paddingRight: isMobile ? '24px' : '60px' }}
      >
        {/* Headline - UPDATED */}
        <h2 
          className="font-work font-bold text-white leading-tight tracking-tight text-[34px] sm:text-[44px] lg:text-[72px]"
          style={{ letterSpacing: '-0.03em' }}
        >
          Welcome to<br />
          <span style={{ color: '#FEB300' }}>Edu</span>
          <span style={{ color: '#00D4FF' }}>Scribe</span>
          {' '}Portal
        </h2>

        {/* Spacer */}
        <div style={{ height: isMobile ? '32px' : '76px' }} />

        {/* CTA Buttons */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-3 sm:gap-4">
          <SignInChooser width={isMobile ? '100%' : '250px'} onOpenChange={setChooserOpen} />

          <Link
            to="/about"
            className="flex items-center justify-center gap-2 px-5 py-4 rounded border-2 border-white text-white font-work font-bold tracking-widest hover:bg-white/10 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
            style={{ height: '58px', width: isMobile ? '100%' : undefined }}
          >
            About us
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </div>

      {/* Carousel Indicators */}
      <div 
        className="absolute bottom-30 z-20 flex items-center gap-1"
        // P3a: with the vision card gone the phone hero ends here, so the dots sit low and clear the buttons.
        style={{ left: isMobile ? '20px' : '60px', bottom: isMobile ? '48px' : '120px' }}
        role="group"
        aria-label="Carousel controls"
      >
        {carouselImages.map((_, index) => (
          <button
            key={index}
            type="button"
            onClick={() => {
              clearTimeout(autoSlideRef.current);
              setCurrentPage(index);
              setTrackPos(index);
            }}
            aria-label={`Show slide ${index + 1} of ${carouselImages.length}`}
            aria-current={currentPage === index ? 'true' : undefined}
            className="grid h-6 w-6 max-md:h-10 max-md:w-10 place-items-center rounded-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
          >
            <span
              className="block h-2 rounded-full transition-all duration-300"
              style={{
                width: currentPage === index ? '20px' : '8px',
                backgroundColor: currentPage === index ? '#FEB300' : 'rgba(255,255,255,0.5)'
              }}
            />
          </button>
        ))}

        {!reduceMotion && (
          <button
            type="button"
            onClick={() => setPaused(p => !p)}
            aria-label={paused ? 'Resume the slideshow' : 'Pause the slideshow'}
            className="ml-2 grid h-6 w-6 max-md:relative max-md:before:absolute max-md:before:-inset-2 max-md:before:content-[''] place-items-center rounded-full text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-transparent"
            style={{ backgroundColor: 'rgba(255,255,255,0.25)' }}
          >
            {paused ? <Play size={12} fill="currentColor" /> : <Pause size={12} fill="currentColor" />}
          </button>
        )}
      </div>
    </div>
  );

  // ============================================
  // FOOTER - UPDATED: Dark blue theme
  // ============================================

  // ============================================
  // MAIN RENDER
  // ============================================
  return (
    <div className="public-shell min-h-viewport" style={{ backgroundColor: '#FAF8FF' }}>
      <PublicHeader isMobile={isMobile} active="Home" />

      <main style={{ paddingTop: navHeight }}>
        {HeroSection()}
      </main>
      <PublicFooter />
    </div>
  );
};

export default Home;