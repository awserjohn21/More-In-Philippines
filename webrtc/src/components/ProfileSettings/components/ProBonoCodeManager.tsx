// src/components/Lawyer/Profile/MonthlyProBonoCodeManager.tsx
// Replace your current ProBonoCodeManager.tsx with this

import { useState, useEffect } from 'react';
import { Accordion, Button, Form, Table, Badge, Spinner, Alert } from "react-bootstrap";
import { FaPlusCircle, FaClipboard, FaCheck, FaInfoCircle, FaInbox, FaCalendarAlt } from "react-icons/fa";

// UPDATE THIS to match your actual config
const PAYWALL_SERVER_URL = 'http://localhost:8084';

interface MonthlyProBonoCode {
  id: number;
  code: string;
  description: string | null;
  valid_month: number;
  valid_year: number;
  valid_period: string;
  is_used: boolean;
  used_by_user_id: number | null;
  created_at: string;
  used_at: string | null;
}

interface ProBonoManagerProps {
  lawyerId: number;
}

/** Admin UI to list, generate, and copy monthly Pro Bono codes for a lawyer. */
export default function MonthlyProBonoCodeManager({ lawyerId }: ProBonoManagerProps) {
  const [codes, setCodes] = useState<MonthlyProBonoCode[]>([]);
  const [loading, setLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Current month/year
  const now = new Date();
  const validMonth = now.getMonth() + 1;
  const validYear = now.getFullYear();
  const months = [
    '', 'January','February','March','April','May','June','July','August','September','October','November','December'
  ];

  /** Fetches monthly Pro Bono codes for lawyerId from paywall server. */
  const fetchCodes = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(
        `${PAYWALL_SERVER_URL}/lawyer-monthly-probono-codes/${lawyerId}`
      );
      if (!response.ok) throw new Error('Failed to fetch codes');
      const data = await response.json();
      setCodes(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch codes');
    } finally {
      setLoading(false);
    }
  };

  /** Calls API to generate a new monthly code, copies to clipboard, refreshes list. */
  const generateCode = async () => {
    if (generating) return;
    setGenerating(true);
    setError('');
    setSuccessMessage('');
    try {
      const response = await fetch(
        `${PAYWALL_SERVER_URL}/generate-monthly-probono-code`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lawyer_id: lawyerId,
            description: description || null,
            valid_month: validMonth,
            valid_year: validYear,
          }),
        }
      );
      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to generate code');
      }
      const data = await response.json();
      setSuccessMessage(`Code generated for ${data.valid_period}: ${data.code}`);
      navigator.clipboard.writeText(data.code);
      setCopiedCode(data.code);
      setDescription('');
      fetchCodes();
      setTimeout(() => setSuccessMessage(''), 8000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate code');
    } finally {
      setGenerating(false);
    }
  };

  // Copy code to clipboard
  const copyToClipboard = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 2000);
  };

  /** True if code's valid month/year is before current month/year. */
  const isCodeExpired = (code: MonthlyProBonoCode) => {
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    if (code.valid_year < currentYear) return true;
    if (code.valid_year === currentYear && code.valid_month < currentMonth) return true;
    return false;
  };

  const isCodeActive = (code: MonthlyProBonoCode) => {
    const now = new Date();
    const currentMonth = now.getMonth() + 1;
    const currentYear = now.getFullYear();
    return code.valid_month === currentMonth && code.valid_year === currentYear;
  };

  /** Returns Badge for code status: Used, Expired, Active Now, or Scheduled. */
  const getStatusBadge = (code: MonthlyProBonoCode) => {
    if (code.is_used) return <Badge bg="secondary">Used</Badge>;
    if (isCodeExpired(code)) return <Badge bg="danger">Expired</Badge>;
    if (isCodeActive(code)) return <Badge bg="success">Active Now</Badge>;
    return <Badge bg="info">Scheduled</Badge>;
  };

  useEffect(() => {
    fetchCodes();
  }, [lawyerId]);

  return (
    <Accordion.Item eventKey="5" className="border rounded-3 mb-2">
      <Accordion.Header className="pe-4 fw-semibold">
        <FaCalendarAlt className="me-2 text-primary" /> Monthly Pro Bono Codes
      </Accordion.Header>

      <Accordion.Body className="bg-light">
        {/* Info Banner */}
        <Alert variant="info" className="mb-3">
          <h6 className="alert-heading d-flex align-items-center mb-2">
            <FaInfoCircle className="me-2" />
            Monthly Pro Bono System
          </h6>
          <ul className="mb-0 small ps-3">
            <li><strong>Monthly Validity:</strong> Each code works only in its specified month</li>
            <li><strong>Global Limit:</strong> Users can book only ONE pro bono per month (total)</li>
            <li><strong>Auto-Expiry:</strong> Codes expire after their valid month ends</li>
          </ul>
        </Alert>

        {/* Generate New Code Section */}
        <div className="p-3 bg-white border rounded shadow-sm mb-4">
          <h6 className="fw-bold mb-3">Generate New Monthly Pro Bono Code</h6>

          {/* Display current month/year (read-only) */}
          <div className="row mb-3">
            <div className="col-md-6">
              <Form.Group>
                <Form.Label className="small fw-bold">Valid Month</Form.Label>
                <Form.Control
                  type="text"
                  value={months[validMonth]}
                  readOnly
                  plaintext
                />
              </Form.Group>
            </div>
            <div className="col-md-6">
              <Form.Group>
                <Form.Label className="small fw-bold">Valid Year</Form.Label>
                <Form.Control
                  type="text"
                  value={validYear}
                  readOnly
                  plaintext
                />
              </Form.Group>
            </div>
          </div>

          <Form.Group className="mb-3">
            <Form.Label className="small fw-bold">Description (optional)</Form.Label>
            <Form.Control
              type="text"
              placeholder="e.g., Low-income client assistance"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={generating}
            />
          </Form.Group>

          <Alert variant="warning" className="small mb-3">
            <strong>⚠️ Restriction:</strong> This code will ONLY work during{' '}
            <strong>{months[validMonth]} {validYear}</strong>. Users can book only once per month (total).
          </Alert>

          <Button 
            className="w-100 fw-bold" 
            onClick={generateCode} 
            disabled={generating}
          >
            {generating ? (
              <><Spinner animation="border" size="sm" className="me-2" /> Generating...</>
            ) : (
              <><FaPlusCircle className="me-2" /> Generate for {months[validMonth]} {validYear}</>
            )}
          </Button>
        </div>

        {/* Messages */}
        {successMessage && (
          <Alert variant="success" dismissible onClose={() => setSuccessMessage('')} className="py-2 small">
            <strong>✓ Success!</strong> {successMessage}
            <br />
            <small className="text-muted">Code copied to clipboard</small>
          </Alert>
        )}
        {error && (
          <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">
            <strong>Error:</strong> {error}
          </Alert>
        )}

        {/* Codes List */}
        <h6 className="fw-bold mb-3">Your Codes ({codes.length})</h6>
        
        {loading ? (
          <div className="text-center py-3">
            <Spinner animation="border" variant="primary" />
          </div>
        ) : codes.length === 0 ? (
          <div className="text-center py-4 text-muted bg-white border rounded">
            <FaInbox size={30} className="mb-2" />
            <p className="mb-0">No codes generated yet</p>
          </div>
        ) : (
          <div className="table-responsive bg-white border rounded mb-3">
            <Table hover size="sm" className="mb-0 align-middle">
              <thead className="table-light">
                <tr style={{ fontSize: '0.8rem' }}>
                  <th>Code</th>
                  <th>Valid Period</th>
                  <th>Description</th>
                  <th>Status</th>
                  <th>Used By</th>
                  <th className="text-end">Copy</th>
                </tr>
              </thead>
              <tbody>
                {codes.map((code) => (
                  <tr 
                    key={code.id} 
                    style={{ fontSize: '0.85rem' }}
                    className={isCodeActive(code) ? 'table-success' : ''}
                  >
                    <td>
                      <code style={{ fontSize: '0.7rem' }}>
                        {code.code.slice(0, 8)}...{code.code.slice(-8)}
                      </code>
                    </td>
                    <td>
                      <strong>{code.valid_period}</strong>
                      {isCodeActive(code) && (
                        <div>
                          <Badge bg="success" className="mt-1" style={{ fontSize: '0.65rem' }}>
                            Active this month
                          </Badge>
                        </div>
                      )}
                    </td>
                    <td style={{ maxWidth: '150px' }} className="text-truncate">
                      {code.description || <span className="text-muted small">—</span>}
                    </td>
                    <td>{getStatusBadge(code)}</td>
                    <td>
                      {code.is_used ? (
                        <Badge bg="info" text="dark">User #{code.used_by_user_id}</Badge>
                      ) : (
                        <span className="text-muted small">—</span>
                      )}
                    </td>
                    <td className="text-end">
                      <Button 
                        variant="link" 
                        size="sm" 
                        className="p-0 border-0"
                        onClick={() => copyToClipboard(code.code)}
                      >
                        {copiedCode === code.code ? (
                          <FaCheck className="text-success" />
                        ) : (
                          <FaClipboard />
                        )}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}

        {/* Legend */}
        <div className="small">
          <strong>Status:</strong>{' '}
          <Badge bg="success" className="ms-2">Active Now</Badge> Usable{' '}
          <Badge bg="info" className="ms-2">Scheduled</Badge> Future{' '}
          <Badge bg="secondary" className="ms-2">Used</Badge> Redeemed{' '}
          <Badge bg="danger" className="ms-2">Expired</Badge> Past
        </div>
      </Accordion.Body>
    </Accordion.Item>
  );
}
