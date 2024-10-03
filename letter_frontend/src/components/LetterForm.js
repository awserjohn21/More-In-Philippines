import { useEffect, useState } from "react";
import { Form, Button, Modal } from 'react-bootstrap';

import Swal from "sweetalert2";

export default function LetterForm({ fillContent }) {
    
    const [date, setDate] = useState('');
    const [recipientName, setRecipientName] = useState('');
    const [recipientDetails, setRecipientDetails] = useState('');
    const [subject, setSubject] = useState('');
    const [senderName, setSenderName] = useState('');
    const [conforme, setConforme] = useState('');
    const [letterContent, setLetterContent] = useState('');

    const [showForm, setShowForm] = useState(false);
    const [isActive, setIsActive] = useState(false);

    const openForm = () => {
        setShowForm(true);
    }

    const closeForm = () => {
        setShowForm(false);
        setDate('');
        setRecipientName('');
        setRecipientDetails('');
        setSubject('');
        setSenderName('');
        setConforme('');
        setLetterContent('');
    }

    useEffect(() => {
        if(date !== '' || recipientName !== '' || recipientDetails !== '' || subject !== '' || senderName !== '' || conforme !== '' || letterContent !== '') {
            setIsActive(true);
        } else {
            setIsActive(false);
        }
    }, [date, recipientName, recipientDetails, subject, senderName, conforme, letterContent])

    // Function that will generate the response content from the backend API
    function generate(e) {

        // Prevent submit event's default behavior
        e.preventDefault();

        // Show loading modal while fetching for data
        Swal.fire({
            title: 'Generating Letter...',
            text: 'Please wait while we generate the letter.',
            allowOutsideClick: false,
            didOpen: () => {
                Swal.showLoading();
            }
        });
    
        fetch(`http://192.168.1.136:8080/form_response`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                date_of_letter: date,
                receiver_name: recipientName,
                receiver_details: recipientDetails,
                subject_of_letter: subject,
                sender: senderName,
                conforme: conforme,
                content: letterContent
            })
        })
        .then(res => res.json())
        .then(data => {
            // Print the response content in the console
            console.log(data);

            // Close loading modal
            Swal.close();

            if(data) {
                Swal.fire({
                    title: "Success",
                    icon: "success",
                    text: "Letter successfully generated!"
                })

                // Pass the generated letter content to the fillSampleContent function in LetterEditor.js
                fillContent(data);

                // Close form after sumbmitting
                closeForm();
            }
        })
        .catch(error => {
            // Handle and log any error during the API call
            console.error('Error generating letter:', error);

            Swal.fire({
                title: "Error",
                icon: "error",
                text: "Error in generating letter"
            })

            closeForm();
        });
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
                        <Form.Group>
                            <Form.Label>Date: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Enter Date (e.g. September 30, 2024" required value={date} onChange={e => {setDate(e.target.value)}}/>
                        </Form.Group>
                        <Form.Group>
                            <Form.Label>Recipient Name: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Name (e.g. John Doe)" required value={recipientName} onChange={e => {setRecipientName(e.target.value)}}/>
                        </Form.Group>
                        <Form.Group>
                            <Form.Label>Recipient Details: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Details (e.g. Software Engineer, Tech Corp, Makati City)" required value={recipientDetails} onChange={e => {setRecipientDetails(e.target.value)}}/>
                        </Form.Group>
                        <Form.Group>
                            <Form.Label>Subject: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Subject of letter (e.g. Demand Letter)" required value={subject} onChange={e => {setSubject(e.target.value)}}/>
                        </Form.Group>
                        <Form.Group>
                            <Form.Label>Sender: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Sender (e.g. Atty. main-dev main-dev)" required value={senderName} onChange={e => {setSenderName(e.target.value)}}/>
                        </Form.Group>
                        <Form.Group>
                            <Form.Label>Conforme:</Form.Label>
                            <Form.Control type="text" placeholder="Conforme (e.g. Yes, by Atty. Nica Rebadomia)" onChange={e => {setConforme(e.target.value)}}/>
                        </Form.Group>
                        <Form.Group>
                            <Form.Label>Content: <span className="text-danger">*</span></Form.Label>
                            <Form.Control type="text" placeholder="Describe the incident or the content of the letter" required value={letterContent} onChange={e => {setLetterContent(e.target.value)}}/>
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