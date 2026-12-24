import type { Metadata } from "next";
import Link from "next/link";
import { FiArrowLeft, FiLock, FiShield } from "react-icons/fi";
import SmsProgramSection from "@/components/legal/SmsProgramSection";
import { COMPANY_ADDRESS, COMPANY_EMAIL, COMPANY_MAILTO, CONTACT_PHONE_DISPLAY, CONTACT_PHONE_TEL } from "@/lib/contact";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "Privacy Policy for CareLinkAI - Learn how we collect, use, and protect your personal information",
};

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 to-white">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-50">
        <div className="max-w-4xl mx-auto px-4 py-4 flex items-center justify-between">
          <Link 
            href="/" 
            className="flex items-center text-slate-600 hover:text-primary-500 transition-colors"
          >
            <FiArrowLeft className="mr-2" />
            Back to Home
          </Link>
          <div className="flex items-center text-primary-500">
            <FiLock className="mr-2" />
            <span className="text-sm font-medium">Privacy Document</span>
          </div>
        </div>
      </header>

      {/* Content */}
      <main className="max-w-4xl mx-auto px-4 py-12">
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8 md:p-12">
          {/* Title */}
          <div className="text-center mb-12">
            <div className="inline-flex items-center justify-center w-16 h-16 bg-secondary-500/10 rounded-full mb-4">
              <FiShield className="w-8 h-8 text-secondary-500" />
            </div>
            <h1 className="text-3xl md:text-4xl font-bold text-slate-900 mb-2">
              Privacy Policy
            </h1>
            <p className="text-slate-500">
              Last Updated: December 23, 2026
            </p>
          </div>

          {/* Content Sections */}
          <div className="prose prose-slate max-w-none">
            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">1</span>
                Introduction
              </h2>
              <p className="text-slate-600 leading-relaxed">
                CareLinkAI (&quot;we,&quot; &quot;our,&quot; or &quot;us&quot;) is committed to protecting your privacy and ensuring the 
                security of your personal information. This Privacy Policy explains how we collect, use, disclose, 
                and safeguard your information when you use our AI-powered senior care placement platform. 
                Please read this policy carefully to understand our practices regarding your data.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">2</span>
                Information We Collect
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                We collect information in several ways:
              </p>
              
              <h3 className="text-lg font-medium text-slate-800 mt-6 mb-3">Information You Provide</h3>
              <ul className="list-disc list-inside text-slate-600 space-y-2 ml-4">
                <li><strong>Account Information:</strong> Name, email address, phone number, password</li>
                <li><strong>Profile Information:</strong> Role (family member, operator), preferences, contact details</li>
                <li><strong>Care Requirements:</strong> Health conditions, care needs, budget, location preferences</li>
                <li><strong>Communication Data:</strong> Messages, inquiries, tour requests, feedback</li>
                <li><strong>Payment Information:</strong> Billing details processed through secure payment providers</li>
                <li><strong>Discharge Planner Requests:</strong> Your name, work email, employer and job role, plus search criteria chosen from fixed lists. Please do not submit patient-identifying information.</li>
              </ul>

              <h3 className="text-lg font-medium text-slate-800 mt-6 mb-3">Information Collected Automatically</h3>
              <ul className="list-disc list-inside text-slate-600 space-y-2 ml-4">
                <li><strong>Device Information:</strong> IP address, browser type, operating system</li>
                <li><strong>Usage Data:</strong> Pages visited, features used, time spent on platform</li>
                <li><strong>Location Data:</strong> General geographic location based on IP address</li>
                <li><strong>Cookies:</strong> Session data, preferences, authentication tokens</li>
              </ul>

              <h3 className="text-lg font-medium text-slate-800 mt-6 mb-3">Sensitive Health Information</h3>
              <div className="bg-primary-50 border border-primary-200 rounded-lg p-4 mt-4">
                <p className="text-primary-800 text-sm">
                  <strong>Health-related information:</strong> We may collect health-related details that you 
                  choose to share so we can help match families with appropriate care options. We share them 
                  with a care provider only as part of a request you make, such as an inquiry, a tour request 
                  or a concierge request. Please share only what a request needs.
                </p>
              </div>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">3</span>
                How We Use Your Information
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                We use collected information for the following purposes:
              </p>
              <ul className="list-disc list-inside text-slate-600 space-y-2 ml-4">
                <li><strong>Service Delivery:</strong> To provide AI-powered care matching and recommendations</li>
                <li><strong>Communication:</strong> To facilitate messaging between families and care providers</li>
                <li><strong>Account Management:</strong> To create, maintain, and secure your account</li>
                <li><strong>Platform Improvement:</strong> To analyze usage patterns and improve our services</li>
                <li><strong>Customer Support:</strong> To respond to inquiries and resolve issues</li>
                <li><strong>Legal Compliance:</strong> To comply with applicable laws and regulations</li>
                <li><strong>Safety & Security:</strong> To detect and prevent fraud or abuse</li>
                <li><strong>Marketing:</strong> To send relevant updates and promotions (with your consent)</li>
              </ul>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">4</span>
                Information Sharing
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                We do not sell your personal information. We may share your information with:
              </p>
              <ul className="list-disc list-inside text-slate-600 space-y-2 ml-4">
                <li><strong>Care Providers:</strong> When you express interest in a facility or request a tour</li>
                <li><strong>Service Providers:</strong> Third parties who assist with payment processing, analytics, and hosting</li>
                <li><strong>Legal Authorities:</strong> When required by law or to protect our rights</li>
                <li><strong>Business Transfers:</strong> In connection with mergers, acquisitions, or asset sales</li>
                <li><strong>With Your Consent:</strong> When you explicitly authorize sharing</li>
              </ul>
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mt-4">
                <p className="text-amber-800 text-sm">
                  <strong>Important:</strong> Health-related details are shared with care providers only as part 
                  of a request you make, such as an inquiry, a tour request or a concierge request.
                </p>
              </div>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">5</span>
                Data Security
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                We use the following measures to protect your information:
              </p>
              <ul className="list-disc list-inside text-slate-600 space-y-2 ml-4">
                <li><strong>Encryption in transit:</strong> Connections to our site use TLS encryption</li>
                <li><strong>Access controls:</strong> Role-based access. Administrator and staff accounts must use two-factor sign-in, and care providers and discharge planners must turn it on before they can open resident or patient records</li>
                <li><strong>Audit logs:</strong> Administrative changes and access to sensitive records are logged</li>
              </ul>
              <p className="text-slate-600 leading-relaxed mt-4">
                No method of transmission or storage is completely secure, and we cannot guarantee absolute security.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">6</span>
                Your Rights & Choices
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                Depending on your location, you may have the following rights:
              </p>
              
              <div className="grid md:grid-cols-2 gap-4">
                <div className="bg-slate-50 rounded-lg p-4">
                  <h4 className="font-medium text-slate-900 mb-2">Access & Portability</h4>
                  <p className="text-slate-600 text-sm">Request a copy of your personal data in a portable format</p>
                </div>
                <div className="bg-slate-50 rounded-lg p-4">
                  <h4 className="font-medium text-slate-900 mb-2">Correction</h4>
                  <p className="text-slate-600 text-sm">Request correction of inaccurate personal information</p>
                </div>
                <div className="bg-slate-50 rounded-lg p-4">
                  <h4 className="font-medium text-slate-900 mb-2">Deletion</h4>
                  <p className="text-slate-600 text-sm">Request deletion of your personal data (subject to legal requirements)</p>
                </div>
                <div className="bg-slate-50 rounded-lg p-4">
                  <h4 className="font-medium text-slate-900 mb-2">Opt-Out</h4>
                  <p className="text-slate-600 text-sm">Opt-out of marketing communications at any time</p>
                </div>
              </div>

              <p className="text-slate-600 leading-relaxed mt-4">
                To exercise these rights, contact us at <a href="mailto:privacy@getcarelinkai.com" className="text-secondary-500 hover:underline">privacy@getcarelinkai.com</a>.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">7</span>
                Cookies & Tracking Technologies
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                We use cookies and similar technologies to enhance your experience:
              </p>
              <ul className="list-disc list-inside text-slate-600 space-y-2 ml-4">
                <li><strong>Essential Cookies:</strong> Required for basic platform functionality and security</li>
                <li><strong>Analytics (with your consent):</strong> Help us understand how users interact with our platform</li>
                <li><strong>Preference Cookies:</strong> Remember your settings and preferences</li>
              </ul>
              <p className="text-slate-600 leading-relaxed mt-4">
                We do not use advertising or marketing trackers.
              </p>
              <p className="text-slate-600 leading-relaxed mt-4">
                You can manage cookie preferences through your browser settings or our cookie consent banner.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">8</span>
                Third-Party Services
              </h2>
              <p className="text-slate-600 leading-relaxed">
                We use third-party services for hosting, email and phone communication, payment processing, 
                error monitoring, analytics and AI-assisted features. Some features send the text you enter 
                to an AI service provider to generate results. These services process information on our 
                behalf under their own terms and privacy policies, and we encourage you to review them.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">9</span>
                Children&apos;s Privacy
              </h2>
              <p className="text-slate-600 leading-relaxed">
                CareLinkAI is not intended for use by individuals under the age of 18. We do not knowingly 
                collect personal information from children. If you believe we have inadvertently collected 
                information from a minor, please contact us immediately so we can delete it.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">10</span>
                Data Retention
              </h2>
              <p className="text-slate-600 leading-relaxed">
                We retain your personal information for as long as necessary to provide our services and 
                fulfill the purposes described in this policy. Certain information may be retained longer 
                as required by law or for legitimate business purposes such as audit trails and legal 
                compliance. You can ask us to delete your information using the contact details below.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">11</span>
                International Data Transfers
              </h2>
              <p className="text-slate-600 leading-relaxed">
                CareLinkAI is operated in the United States. If you use our platform from another country, 
                your information will be transferred to and processed in the United States and wherever 
                our service providers operate.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">12</span>
                California Privacy Rights (CCPA)
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                California residents have additional rights under the California Consumer Privacy Act:
              </p>
              <ul className="list-disc list-inside text-slate-600 space-y-2 ml-4">
                <li>Right to know what personal information is collected</li>
                <li>Right to know if personal information is sold or disclosed</li>
                <li>Right to opt-out of the sale of personal information</li>
                <li>Right to non-discrimination for exercising privacy rights</li>
              </ul>
              <p className="text-slate-600 leading-relaxed mt-4">
                <strong>We do not sell your personal information.</strong>
              </p>
            </section>

            <SmsProgramSection number={13} accent="var(--color-secondary-500)" />

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">14</span>
                Changes to This Policy
              </h2>
              <p className="text-slate-600 leading-relaxed">
                We may update this Privacy Policy periodically to reflect changes in our practices or 
                applicable laws. We will notify you of material changes by posting the updated policy 
                on our platform and updating the &quot;Last Updated&quot; date. We encourage you to review this 
                policy regularly.
              </p>
            </section>

            <section className="mb-10">
              <h2 className="text-xl font-semibold text-slate-900 mb-4 flex items-center">
                <span className="w-8 h-8 bg-secondary-500 text-white rounded-full flex items-center justify-center text-sm font-bold mr-3">15</span>
                Contact Us
              </h2>
              <p className="text-slate-600 leading-relaxed mb-4">
                If you have questions, concerns, or requests regarding this Privacy Policy or our data practices, 
                please contact us:
              </p>
              <div className="bg-slate-50 rounded-lg p-6 border border-slate-200">
                <p className="text-slate-900 font-semibold mb-2">Privacy contact: Chris Tolliver, Founder</p>
                <p className="text-slate-600">Email: <a href={COMPANY_MAILTO} className="hover:underline">{COMPANY_EMAIL}</a></p>
                <p className="text-slate-600">Phone: <a href={CONTACT_PHONE_TEL} className="hover:underline">{CONTACT_PHONE_DISPLAY}</a></p>
                <p className="text-slate-600">Address: {COMPANY_ADDRESS}</p>
              </div>
            </section>
          </div>
        </div>

        {/* Related Links */}
        <div className="mt-8 text-center">
          <p className="text-slate-500 mb-4">Related Documents</p>
          <div className="flex justify-center gap-4">
            <Link 
              href="/terms" 
              className="px-6 py-2 bg-white border border-slate-200 rounded-lg text-slate-700 hover:border-secondary-500 hover:text-secondary-500 transition-colors"
            >
              Terms of Service
            </Link>
            <Link 
              href="/contact" 
              className="px-6 py-2 bg-white border border-slate-200 rounded-lg text-slate-700 hover:border-secondary-500 hover:text-secondary-500 transition-colors"
            >
              Contact Us
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
