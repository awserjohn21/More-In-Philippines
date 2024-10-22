import { useEffect, useState } from "react";
import { Form, Button, Modal } from 'react-bootstrap';

import { generateContent } from "../configurations/ApiConfig";

import Swal from "sweetalert2";

export default function LetterForm({ fillContent }) {
    
    const [documentType, setDocumentType] = useState('Letter');
    const [date, setDate] = useState('');
    const [opponentName, setOpponentName] = useState('');
    const [opponentDetails, setOpponentDetails] = useState('');
    const [legalConcern, setLegalConcern] = useState('');
    const [senderName, setSenderName] = useState('');
    const [engagement, setEngagement] = useState('No');
    const [client, setClient] = useState('');
    const [clientDetails, setClientDetails] = useState('');
    const [amount, setAmount] = useState('0');
    const [letterContent, setLetterContent] = useState('');

    const [showForm, setShowForm] = useState(false);
    const [isActive, setIsActive] = useState(false);

    const openForm = () => {
        setShowForm(true);
    }

    const closeForm = () => {
        setShowForm(false);
        setDate('');
        setOpponentName('');
        setOpponentDetails('');
        setLegalConcern('');
        setEngagement('No')
        setSenderName('');
        setClient('');
        setClientDetails('')
        setAmount('0')
        setLetterContent('');
    }

    useEffect(() => {
        if(date !== '' || opponentName !== '' || opponentDetails !== '' || legalConcern !== '' || senderName !== '' || client !== '' || letterContent !== '') {
            setIsActive(true);
        } else {
            setIsActive(false);
        }
    }, [date, opponentName, opponentDetails, legalConcern, senderName, client, letterContent])

    // Function that will generate the response content from the backend API
    async function generate(e) {

        // Prevent submit event's default behavior
        e.preventDefault();

        // Show loading modal while fetching data
        Swal.fire({
            title: `Generating ${documentType}...`,
            text: 'Please wait while we generate the document.',
            allowOutsideClick: false,
            didOpen: () => {
                Swal.showLoading();
            }
        });
    
        // Collect the form data
        const formData = {
            date,
            opponent: opponentName,
            opponent_details: opponentDetails,
            legal_concern: legalConcern,
            sender: senderName,
            client,
            client_details: clientDetails,
            amount_involved: amount,
            concern: letterContent,
        };

        try {
            // Use generateContent function to fetch data
            const data =  await generateContent(documentType, formData);

            Swal.close(); // Close loading modal

            if(data.Error) {
                Swal.fire({
                    title: `Failed to Generate ${documentType}`,
                    icon: 'error',
                    text: data.Error
                });

                closeForm();
            }
            else {
                Swal.fire({
                    title: 'Success',
                    icon: 'success',
                    text: `${documentType} successfully generated!`
                });

                // console.log(data);
                fillContent(data); // // Pass the generated letter content to the fillContent function in LetterEditor.js
                closeForm(); // CLose form after submiting
            }
        }
        catch (error){
            Swal.close();
            Swal.fire({
                title: 'Error',
                icon:'error',
                text: `An error occured while generating ${documentType}`
            });

            closeForm();
        }
    }

    return (
        <>
            <Button variant='dark' onClick={() => openForm()}>Open Form</Button>

            <Modal className='' show={showForm} onHide={closeForm} centered>
                <Form onSubmit={e => generate(e)}>
                    <Modal.Header closeButton>
                        <Modal.Title>Letter Generator</Modal.Title>
                    </Modal.Header>
                    <Modal.Body>

                        {/* Document Type Dropdown */}
                        <Form.Group>
                            <Form.Label>Type of Document: <span className="text-danger">*</span></Form.Label>
                            <Form.Control as="select" value={documentType} onChange={e => setDocumentType(e.target.value)}>
                                <option value="Letter">Letter</option>
                                <option value="Pleading">Pleading</option>
                                <option value="Judicial Affidavit">Judicial Affidavit</option>
                            </Form.Control>
                        </Form.Group>

                        {/* Date Input */}
                        <Form.Group>
                            <Form.Label>Date: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Enter Date (e.g. September 30, 2024" required value={date} onChange={e => {setDate(e.target.value)}}/>
                        </Form.Group>

                        {/* Opponent Name Input */}
                        <Form.Group>
                            <Form.Label>Opponent Name: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Name (e.g. John Doe)" required value={opponentName} onChange={e => {setOpponentName(e.target.value)}}/>
                        </Form.Group>

                        {/* Opponent Details Input */}
                        <Form.Group>
                            <Form.Label>Opponent Details: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Details (e.g. His/Her address)" required value={opponentDetails} onChange={e => {setOpponentDetails(e.target.value)}}/>
                        </Form.Group>

                        {/* Subject Input */}
                        <Form.Group>
                            <Form.Label>Legal Concern: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Subject of letter (e.g. Demand Letter)" required value={legalConcern} onChange={e => {setLegalConcern(e.target.value)}}/>
                        </Form.Group>

                        {/* Engagement Radio Buttons */}
                        <Form.Group>
                            <Form.Label>Engagement with Legal Council: <span className="text-danger">*</span></Form.Label>
                            <div>
                                <Form.Check 
                                    inline 
                                    type="radio" 
                                    label="Yes" 
                                    name="engagement" 
                                    value="Yes" 
                                    checked={engagement === 'Yes'} 
                                    onChange={e => setEngagement(e.target.value)}
                                />
                                <Form.Check 
                                    inline 
                                    type="radio" 
                                    label="No" 
                                    name="engagement" 
                                    value="No" 
                                    checked={engagement === 'No'} 
                                    onChange={e => setEngagement(e.target.value)}
                                />
                            </div>
                        </Form.Group>

                        {/* Conditional Placeholder of Sender */}
                        {engagement === 'Yes' && (
                            <Form.Group>
                                <Form.Label>Sender: <span className="text-danger">*</span></Form.Label>
                                <Form.Control type="text" placeholder="Sender (e.g. Atty. main-dev main-dev)" required value={senderName} onChange={e => {setSenderName(e.target.value)}}/>
                            </Form.Group>
                        )}
                        {engagement === 'No' && (
                            <Form.Group>
                                <Form.Label>Sender: <span className="text-danger">*</span></Form.Label>
                                <Form.Control type="text" placeholder="Sender (e.g. Your name)" required value={senderName} onChange={e => {setSenderName(e.target.value)}}/>
                            </Form.Group>
                        )}

                        {/* Conditional Rendering of Client information */}
                        {engagement === 'Yes' && (
                            <>
                            {/* Client Name input */}
                            <Form.Group>
                                <Form.Label>Client: <span className="text-danger">*</span></Form.Label>
                                <Form.Control type="text" placeholder="Client Name (e.g. Your name)" required value={client} onChange={e => {setClient(e.target.value)}}/>
                            </Form.Group>

                            {/* Client Details Input */}
                            <Form.Group>
                                <Form.Label>Client Details: <span className="text-danger">*</span></Form.Label>
                                <Form.Control type="text" placeholder="Client Details (e.g. Your address)" required value={clientDetails} onChange={e => {setClientDetails(e.target.value)}}/>
                            </Form.Group>
                            </>
                        )}

                        {/* Amount Input */}
                        <Form.Group>
                            <Form.Label>Amount Involved (Php): </Form.Label>
                            <Form.Control type="text" placeholder="Amount involved in the incident" value={amount} onChange={e => {setAmount(e.target.value)}}/>
                        </Form.Group>

                        {/* Description Input */}
                        <Form.Group>
                            <Form.Label>Concern: <span className="text-danger">*</span></Form.Label>
                            <Form.Control as="textarea" type="text" placeholder="Describe the incident or the your concern" required value={letterContent} onChange={e => {setLetterContent(e.target.value)}}/>
                        </Form.Group>

                    </Modal.Body>
                    <Modal.Footer>
                        <Button variant="secondary" onClick={closeForm}>Close</Button>
                        {
                            (isActive === true)
                            ?
                            <Button variant="primary" type="submit">Confirm</Button>
                            :
                            <Button variant="primary" type="submit" disabled>Confirm</Button>
                        }
                    </Modal.Footer>
                </Form>
            </Modal>
        </>
    )
}